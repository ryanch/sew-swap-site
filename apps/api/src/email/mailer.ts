import { randomUUID } from 'node:crypto';
import type { Timestamp } from '@google-cloud/firestore';
import nodemailer from 'nodemailer';
import { config } from '../config';
import { col, db, now } from '../db/firestore';

// Pooled, so a batch reuses a few connections and stays under the provider's send rate.
export const mailer = nodemailer.createTransport({
  pool: true,
  maxConnections: 5,
  rateDelta: 1000,
  rateLimit: config.smtp.maxPerSecond,
  host: config.smtp.host,
  port: config.smtp.port,
  secure: config.smtp.port === 465,
  auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
});

export function sendMail(to: string, subject: string, text: string, html?: string) {
  return mailer.sendMail({ from: config.smtp.from, to, subject, text, html });
}

export type EmailKind = 'makers_published' | 'new_pairing' | 'confirm_reminder' | 'ship_reminder' | 'package_shipped' | 'helper_invite' | 'signup_received' | 'progress_post';

export type Email = { subject: string; text: string; html: string };

export type Recipient = { userId: string; email: string };

/** The `emailLog/{EmailId}` doc. */
export type EmailLogDoc = {
  EmailId: string;
  UserId: string;
  SentAt: Timestamp;
  Kind: EmailKind;
  SwapId: string | null;
  Subject: string;
  Body: string;
  Status: 'queued' | 'sending' | 'sent' | 'failed';
  /** Bumped each time a failed email is queued again (email/queue.ts names the task with it). */
  Attempt?: number;
};

/**
 * Sends a notification and keeps a copy in the email log, so the person can read it again in the app.
 * The entry is written first as 'sending', then marked 'sent' or 'failed'. Only 'sent' emails are shown
 * as sent. An entry left at 'sending' (the server stopped mid-send) may have gone out, so it still
 * holds back repeat reminders rather than risk emailing someone twice.
 */
export async function sendUserMail(to: Recipient, kind: EmailKind, swapId: string | null, email: Email) {
  const emailId = randomUUID();
  const log = col.emailLog.doc(emailId);
  const entry: EmailLogDoc = {
    EmailId: emailId,
    UserId: to.userId,
    SentAt: now(),
    Kind: kind,
    SwapId: swapId,
    Subject: email.subject,
    Body: email.text,
    Status: 'sending',
  };
  await log.create(entry);
  try {
    await sendMail(to.email, email.subject, email.text, email.html);
  } catch (err) {
    await log.update({ Status: 'failed' });
    throw err;
  }
  await log.update({ Status: 'sent' });
}

/**
 * Like sendUserMail, but at most once per `emailId` (a fixed id, such as one per swap and person),
 * even if two runs overlap. Claiming the log entry in a transaction decides who sends: a 'sent' or
 * 'sending' entry means it's done (or under way), and a 'queued' or 'failed' one is sent now.
 * Returns false when it was skipped.
 */
export async function sendUserMailOnce(emailId: string, to: Recipient, kind: EmailKind, swapId: string | null, email: Email) {
  const log = col.emailLog.doc(emailId);
  const entry: EmailLogDoc = {
    EmailId: emailId,
    UserId: to.userId,
    SentAt: now(),
    Kind: kind,
    SwapId: swapId,
    Subject: email.subject,
    Body: email.text,
    Status: 'sending',
  };
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(log);
    const status = snap.exists ? (snap.data() as EmailLogDoc).Status : undefined;
    if (status === 'sent' || status === 'sending') return false;
    // Merged, so a queued entry keeps its Attempt.
    tx.set(log, entry, { merge: true });
    return true;
  });
  if (!claimed) return false;
  try {
    await sendMail(to.email, email.subject, email.text, email.html);
  } catch (err) {
    await log.update({ Status: 'failed' });
    throw err;
  }
  await log.update({ Status: 'sent' });
  return true;
}
