import { config } from '../config';
import { col, getMany, now, rows, todayUtc } from '../db/firestore';
import type { UserDoc } from '../db/people';
import { sendToMany, sendUserMailOnce, type Recipient } from '../email/mailer';
import { shipDayEmail } from '../email/templates';
import { toSwap, type SwapDoc } from '../swaps/access';

type Log = { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void };

/** One email per swap and person, so running the job twice (a retry, or an admin) never repeats it. */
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
    const email = shipDayEmail(toSwap(doc), config.appBaseUrl);
    let skipped = 0;
    const { sent, failed } = await sendToMany(
      makers,
      async (m) => {
        if (!(await sendUserMailOnce(shipDayEmailId(swapId, m.userId), m, 'ship_reminder', swapId, email))) skipped++;
      },
      log,
    );
    const emailed = sent - skipped;
    if (emailed > 0) await col.swaps.doc(swapId).update({ ShipReminderEmailedAt: now() });
    const result = { swapId, title: doc.Title, makers: makers.length, emailed, alreadySent: skipped, failed };
    log.info(result, 'Ship-by reminders');
    results.push(result);
  }
  return { day, swaps: results };
}
