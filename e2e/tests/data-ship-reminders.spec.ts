import { expect, test } from '@playwright/test';
import { adminUser, ALL_TICKED, assign, createSwap, day, getJson, newMember, newUser, runId, US_ADDRESS, type User } from '../helpers/api';
import { nameFields } from '../helpers/signup';

// The daily ship-by job (POST /api/jobs/ship-reminders): on a published swap's ShipBy day it emails
// each maker who still has a package not marked shipped, once. Cloud Scheduler calls it in
// production; signed-in admins can too.

test.describe.configure({ mode: 'serial' });

type LoggedEmail = { emailId: string; kind: string; swapId: string | null; subject: string; body: string };
const emails = async (u: User) => (await getJson(u.api, '/api/me/emails')).emails as LoggedEmail[];
const shipEmails = async (u: User, swapId: string) => (await emails(u)).filter((e) => e.kind === 'ship_reminder' && e.swapId === swapId);
type JobResult = { day: string; swaps: { swapId: string; makers: number; emailed: number; alreadySent: number; failed: number }[] };

const run = runId();

test('makers with a package to mail are emailed on the ship-by day, once', async () => {
  const admin = await adminUser();
  const person = (name: string) => ({ ...US_ADDRESS, ...nameFields(`${name} ${run}`) });
  const dates = { makingDeadline: day(0), shipBy: day(0) };
  const dueToday = await createSwap(admin.api, `Ship today ${run}`, dates);
  const notPublished = await createSwap(admin.api, `Ship unpublished ${run}`, dates);
  const dueTomorrow = await createSwap(admin.api, `Ship tomorrow ${run}`, { shipBy: day(1) });

  const maker = await newMember('srmaker', dueToday, person('Maker'));
  const shipped = await newMember('srshipped', dueToday, person('Shipped'));
  const recipient = await newMember('srrecipient', dueToday, person('Recipient'));
  const unpublishedMaker = await newMember('srunpub', notPublished, person('Unpublished'));
  const unpublishedRecipient = await newMember('srunpubr', notPublished, person('Unpublished recipient'));
  const tomorrowMaker = await newMember('srtomorrow', dueTomorrow, person('Tomorrow'));
  const tomorrowRecipient = await newMember('srtomorrowr', dueTomorrow, person('Tomorrow recipient'));
  for (const [swapId, from, to] of [
    [dueToday, maker, recipient],
    [dueToday, shipped, recipient],
    [notPublished, unpublishedMaker, unpublishedRecipient],
    [dueTomorrow, tomorrowMaker, tomorrowRecipient],
  ] as const) expect((await assign(admin.api, swapId, from.userId, to.userId)).status()).toBe(200);
  for (const swapId of [dueToday, dueTomorrow]) {
    expect((await admin.api.post(`/api/swaps/${swapId}/publish`, { data: { confirm: true } })).status()).toBe(200);
  }
  // One maker has already shipped and added the tracking number.
  expect((await shipped.api.post(`/api/swaps/${dueToday}/makes/${recipient.userId}/confirm`, { data: ALL_TICKED })).status()).toBe(200);
  const ship = await shipped.api.post(`/api/swaps/${dueToday}/makes/${recipient.userId}/ship`, { data: { carrier: 'usps', trackingNumber: '9400111899223856920000' } });
  expect(ship.status(), await ship.text()).toBe(200);
  expect((await getJson(admin.api, `/api/swaps/${dueToday}`)).swap.shipReminderEmailedAt).toBeNull();

  // Only admins (and Cloud Scheduler's signed token) can run it.
  expect((await maker.api.post('/api/jobs/ship-reminders', { data: {} })).status()).toBe(403);
  const outsider = await newUser('sroutsider');
  expect((await outsider.api.post('/api/jobs/ship-reminders', { headers: { authorization: 'Bearer not-a-token' }, data: {} })).status()).toBe(403);

  const first = await admin.api.post('/api/jobs/ship-reminders', { data: {} });
  expect(first.status()).toBe(200);
  const result = (await first.json()) as JobResult;
  expect(result.day).toBe(day(0));
  expect(result.swaps.find((s) => s.swapId === dueToday)).toMatchObject({ makers: 1, emailed: 1, alreadySent: 0, failed: 0 });
  expect(result.swaps.map((s) => s.swapId)).not.toContain(notPublished);
  expect(result.swaps.map((s) => s.swapId)).not.toContain(dueTomorrow);

  const [sent] = await shipEmails(maker, dueToday);
  expect(sent.subject).toBe(`Ship today ${run}: please mail your swap package today`);
  expect(sent.body).toContain(`today is the day to mail your package for the Ship today ${run} swap. If you have already sent it, thank you!`);
  expect(sent.body).toMatch(/view your swap here:\nhttps?:\/\/\S+\/makes\n/);
  expect(await shipEmails(shipped, dueToday)).toHaveLength(0);
  expect(await shipEmails(recipient, dueToday)).toHaveLength(0);
  expect((await emails(unpublishedMaker)).filter((e) => e.kind === 'ship_reminder')).toHaveLength(0);
  expect((await emails(tomorrowMaker)).filter((e) => e.kind === 'ship_reminder')).toHaveLength(0);
  expect((await getJson(admin.api, `/api/swaps/${dueToday}`)).swap.shipReminderEmailedAt).toEqual(expect.any(String));

  // It counts as the day's ship reminder, so a manual one isn't sent on top of it.
  const manual = await admin.api.post(`/api/swaps/${dueToday}/reminders`, { data: { userIds: [maker.userId], kind: 'ship' } });
  expect(await manual.json()).toMatchObject({ sent: 0, skippedRecent: 1 });

  // Running it again (a retry, or a second run that day) emails nobody twice.
  const again = (await (await admin.api.post('/api/jobs/ship-reminders', { data: {} })).json()) as JobResult;
  expect(again.swaps.find((s) => s.swapId === dueToday)).toMatchObject({ makers: 1, emailed: 0, alreadySent: 1 });
  expect(await shipEmails(maker, dueToday)).toHaveLength(1);
});
