import { col, getMany, now, rows, todayUtc } from '../db/firestore';
import type { UserDoc } from '../db/people';
import type { Recipient } from '../email/mailer';
import { queueEmails } from '../email/queue';
import type { SwapDoc } from '../swaps/access';

type Log = { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void };

/**
 * One email per swap and person, so running the job twice (a retry, or an admin) never repeats it.
 * Queued (email/queue.ts); `queued` counts the emails queued this run (or sent, without a queue). */
export const shipDayEmailId = (swapId: string, userId: string) => `shipday_${swapId}_${userId}`;

/**
 * Emails makers on a swap's ship-by day (ShipBy is `day`). Only swaps whose makers are published
 * (before that nobody knows who to ship to), and only makers with a pairing not marked shipped yet.
 * Logged as `ship_reminder`, so managers see it as the last ship reminder and a manual one isn't
 * sent on top of it within the day. Run daily by Cloud Scheduler (see deploy.sh).
 */
export async function sendShipDayReminders(log: Log, day = todayUtc()) {
  const swaps = rows<SwapDoc>(await col.swaps.where('ShipBy', '==', day).get()).filter((s) => s.MakersPublishedAt);
  const results = [];
  for (const doc of swaps) {
    const swapId = doc.SwapId;
    const pairs = rows<{ MakerId: string; ShippedAt?: unknown }>(await col.assignments.where('SwapId', '==', swapId).get());
    const makerIds = [...new Set(pairs.filter((a) => !a.ShippedAt).map((a) => a.MakerId))];
    const users = await getMany<UserDoc>(col.users, makerIds);
    const makers: Recipient[] = makerIds.filter((id) => users.has(id)).map((id) => ({ userId: id, email: users.get(id)!.Email }));
    const { queued, skipped, failed } = await queueEmails(
      swapId,
      makers.map((m) => ({ emailId: shipDayEmailId(swapId, m.userId), to: m, template: 'ship_day' })),
      log,
    );
    if (queued > 0) await col.swaps.doc(swapId).update({ ShipReminderEmailedAt: now() });
    const result = { swapId, title: doc.Title, makers: makers.length, queued, alreadySent: skipped, failed };
    log.info(result, 'Ship-by reminders');
    results.push(result);
  }
  return { day, swaps: results };
}
