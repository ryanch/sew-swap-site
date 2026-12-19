import { createHash } from 'node:crypto';
import { CloudTasksClient } from '@google-cloud/tasks';
import { config } from '../config';
import { col, db, now } from '../db/firestore';
import type { UserDoc } from '../db/people';
import { getSwap } from '../swaps/access';
import { sendUserMailOnce, type Email, type EmailKind, type EmailLogDoc, type Recipient } from './mailer';
import { makersPublishedEmail, progressPostEmail, reminderEmail, shipDayEmail, shipReminderEmail } from './templates';

// Bulk emails (publishing makers, reminders, the daily jobs) go through one Cloud Tasks queue. The
// queue's rate (10 a second, set in deploy.sh) holds across every API instance, so together they
// stay under SES's 14 a second, and the queue retries failed sends. Each email is an `emailLog` entry
// first, marked 'queued'; the task (routes/tasks.ts) rebuilds the email and sends it with
// sendUserMailOnce, so a task that runs twice still emails once.
//
// Without TASKS_QUEUE (compose, e2e) the same entries are made and sent right away, in the request.

/** Which email a task sends. Rebuilt from the swap when the task runs, so tasks carry no email text. */
export const TEMPLATES = {
  makers_published: { kind: 'makers_published', build: makersPublishedEmail },
  confirm_reminder: { kind: 'confirm_reminder', build: reminderEmail },
  ship_reminder: { kind: 'ship_reminder', build: (s, url) => shipReminderEmail(s, url) },
  ship_day: { kind: 'ship_reminder', build: shipDayEmail },
  progress_post: { kind: 'progress_post', build: progressPostEmail },
} satisfies Record<string, { kind: EmailKind; build: (swap: Swap, appBaseUrl: string) => Email }>;

export type Template = keyof typeof TEMPLATES;
type Swap = NonNullable<Awaited<ReturnType<typeof getSwap>>>;

/** What a task carries. */
export type TaskPayload = { emailId: string; userId: string; template: Template; swapId: string };

export type BulkEmail = { emailId: string; to: Recipient; template: Template };

type Log = { error: (obj: object, msg: string) => void };

/**
 * The task id: a hash of the email id (Cloud Tasks wants no sequential prefixes) and the attempt.
 * Creating a task whose id was used in the last hour or so fails with ALREADY_EXISTS, which is how
 * queuing the same email twice makes only one task. A failed email queued again gets a new attempt.
 */
export const taskId = (emailId: string, attempt: number) =>
  `${createHash('sha256').update(emailId).digest('hex').slice(0, 32)}-${attempt}`;

/**
 * What to do with an email given its log entry: queue it as `attempt`, or skip it (sent, or being
 * sent). A 'queued' entry is queued again with the same attempt: if its task exists, Cloud Tasks
 * refuses the copy; if creating it failed before, this makes it.
 */
export function nextStep(entry: Pick<EmailLogDoc, 'Status' | 'Attempt'> | undefined): { queue: false } | { queue: true; attempt: number; write: boolean } {
  if (!entry) return { queue: true, attempt: 0, write: true };
  const attempt = entry.Attempt ?? 0;
  if (entry.Status === 'queued') return { queue: true, attempt, write: false };
  if (entry.Status === 'failed') return { queue: true, attempt: attempt + 1, write: true };
  return { queue: false };
}

/** The Cloud Tasks task for one email: a POST to routes/tasks.ts, signed as TASKS_INVOKER_EMAIL. */
export function toTask(parent: string, payload: TaskPayload, attempt: number) {
  return {
    name: `${parent}/tasks/${taskId(payload.emailId, attempt)}`,
    httpRequest: {
      httpMethod: 'POST' as const,
      url: config.tasks.url,
      headers: { 'Content-Type': 'application/json' },
      body: Buffer.from(JSON.stringify(payload)).toString('base64'),
      oidcToken: { serviceAccountEmail: config.tasks.invokerEmail, audience: config.tasks.audience },
    },
  };
}

type TasksClient = Pick<CloudTasksClient, 'createTask'>;
let client: TasksClient | undefined;
const tasksClient = () => (client ??= new CloudTasksClient());

function queuePath() {
  const { queue, location, invokerEmail } = config.tasks;
  if (!queue) return undefined;
  if (!location || !invokerEmail) throw new Error('TASKS_QUEUE needs TASKS_LOCATION and TASKS_INVOKER_EMAIL');
  return `projects/${config.projectId}/locations/${location}/queues/${queue}`;
}

/** gRPC's ALREADY_EXISTS: a task with that id was made already. */
const alreadyExists = (err: unknown) => (err as { code?: number }).code === 6;

/** Runs `fn` on every item, `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Queues one email per item for `swapId`. Each gets an `emailLog` entry marked 'queued' (holding back
 * repeat reminders like a sent one would), unless that email id is already sent or being sent.
 * Returns how many were queued, how many were skipped as already sent or queued, and how many
 * couldn't be queued (marked 'failed', so queuing them again retries them). Without a queue, the
 * emails are sent now and `failed` also counts the sends that failed.
 */
export async function queueEmails(swapId: string, items: BulkEmail[], log: Log) {
  const parent = queuePath();
  const swap = await getSwap(swapId);
  if (!swap) throw new Error(`Swap ${swapId} not found`);
  let queued = 0;
  let skipped = 0;
  let failed = 0;
  const toSend: BulkEmail[] = [];

  await eachLimited(items, 20, async (item) => {
    const { kind, build } = TEMPLATES[item.template];
    const email = build(swap, config.appBaseUrl);
    const ref = col.emailLog.doc(item.emailId);
    let step: ReturnType<typeof nextStep>;
    try {
      step = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const s = nextStep(snap.exists ? (snap.data() as EmailLogDoc) : undefined);
        if (s.queue && s.write) {
          const entry: EmailLogDoc = {
            EmailId: item.emailId,
            UserId: item.to.userId,
            SentAt: now(),
            Kind: kind,
            SwapId: swapId,
            Subject: email.subject,
            Body: email.text,
            Status: 'queued',
            Attempt: s.attempt,
          };
          tx.set(ref, entry);
        }
        return s;
      });
    } catch (err) {
      failed++;
      log.error({ err, userId: item.to.userId }, 'Could not queue email');
      return;
    }
    if (!step.queue) {
      skipped++;
      return;
    }
    if (!parent) {
      toSend.push(item);
      return;
    }
    const payload: TaskPayload = { emailId: item.emailId, userId: item.to.userId, template: item.template, swapId };
    try {
      await tasksClient().createTask({ parent, task: toTask(parent, payload, step.attempt) });
      queued++;
    } catch (err) {
      if (alreadyExists(err)) {
        skipped++;
        return;
      }
      failed++;
      log.error({ err, userId: item.to.userId }, 'Could not queue email');
      await ref.update({ Status: 'failed' }).catch(() => undefined);
    }
  });

  // No queue: send now, at most the transport's rate (one instance), as before the queue existed.
  await eachLimited(toSend, 10, async (item) => {
    try {
      const outcome = await deliverQueuedEmail({ emailId: item.emailId, userId: item.to.userId, template: item.template, swapId });
      if (outcome === 'sent') queued++;
      else if (outcome === 'skipped') skipped++;
      else failed++;
    } catch (err) {
      failed++;
      log.error({ err, userId: item.to.userId }, 'Could not send email');
    }
  });
  return { queued, skipped, failed };
}

/**
 * Sends one queued email (the task's work). 'skipped' when it was sent already; 'dropped' when the
 * person or swap is gone (marked failed, and not worth retrying). Throws when the send fails, so the
 * task is retried.
 */
export async function deliverQueuedEmail(payload: TaskPayload): Promise<'sent' | 'skipped' | 'dropped'> {
  const template = TEMPLATES[payload.template];
  const [user, swap] = await Promise.all([col.users.doc(payload.userId).get(), getSwap(payload.swapId)]);
  const email = (user.data() as UserDoc | undefined)?.Email;
  if (!template || !email || !swap) {
    await col.emailLog.doc(payload.emailId).update({ Status: 'failed' }).catch(() => undefined);
    return 'dropped';
  }
  const sent = await sendUserMailOnce(
    payload.emailId,
    { userId: payload.userId, email },
    template.kind,
    payload.swapId,
    template.build(swap, config.appBaseUrl),
  );
  return sent ? 'sent' : 'skipped';
}

/** For tests: stand in for Cloud Tasks. */
export function setTasksClient(fake: TasksClient | undefined) {
  client = fake;
}
