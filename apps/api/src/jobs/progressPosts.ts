import { config } from '../config';
import { col, getMany, now, rows, todayUtc } from '../db/firestore';
import type { UserDoc } from '../db/people';
import { sendToMany, sendUserMailOnce, type Recipient } from '../email/mailer';
import { progressPostEmail } from '../email/templates';
import { toSwap, type SwapDoc } from '../swaps/access';

type Log = { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void };

/** One email per swap and person, so running the job twice (a retry, or an admin) never repeats it. */
export const progressPostEmailId = (swapId: string, userId: string) => `progress_${swapId}_${userId}`;

/**
 * Emails everyone who makes for someone in a swap whose progress post (MakingDeadline) is `day`.
 * People without a pairing aren't making anything, so they're left out, whether or not makers are
 * published yet (the email never names a partner). Run daily by Cloud Scheduler (see deploy.sh).
 */
export async function sendProgressPostReminders(log: Log, day = todayUtc()) {
  const swaps = rows<SwapDoc>(await col.swaps.where('MakingDeadline', '==', day).get());
  const results = [];
  for (const doc of swaps) {
    const swapId = doc.SwapId;
    const pairs = rows<{ MakerId: string }>(await col.assignments.where('SwapId', '==', swapId).get());
    const makerIds = [...new Set(pairs.map((a) => a.MakerId))];
    const users = await getMany<UserDoc>(col.users, makerIds);
    const makers: Recipient[] = makerIds.filter((id) => users.has(id)).map((id) => ({ userId: id, email: users.get(id)!.Email }));
    const email = progressPostEmail(toSwap(doc), config.appBaseUrl);
    let skipped = 0;
    const { sent, failed } = await sendToMany(
      makers,
      async (m) => {
        if (!(await sendUserMailOnce(progressPostEmailId(swapId, m.userId), m, 'progress_post', swapId, email))) skipped++;
      },
      log,
    );
    const emailed = sent - skipped;
    if (emailed > 0) await col.swaps.doc(swapId).update({ ProgressPostEmailedAt: now() });
    const result = { swapId, title: doc.Title, makers: makers.length, emailed, alreadySent: skipped, failed };
    log.info(result, 'Progress post reminders');
    results.push(result);
  }
  return { day, swaps: results };
}
