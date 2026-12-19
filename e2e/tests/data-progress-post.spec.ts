import { expect, test } from '@playwright/test';
import { adminUser, assign, createSwap, day, getJson, newMember, newUser, runId, US_ADDRESS, type User } from '../helpers/api';
import { nameFields } from '../helpers/signup';

// The daily progress post job (POST /api/jobs/progress-post-reminders): on a swap's progress post
// day it emails everyone making for someone, once. Cloud Scheduler calls it in production; signed-in
// admins can too.

test.describe.configure({ mode: 'serial' });

type LoggedEmail = { emailId: string; kind: string; swapId: string | null; subject: string; body: string };
const emails = async (u: User) => (await getJson(u.api, '/api/me/emails')).emails as LoggedEmail[];
const progressEmails = async (u: User, swapId: string) =>
  (await emails(u)).filter((e) => e.kind === 'progress_post' && e.swapId === swapId);
type JobResult = { day: string; swaps: { swapId: string; makers: number; queued: number; alreadySent: number; failed: number }[] };

const run = runId();
const DIRECTIONS = 'Post a photo of your fabric pull.\nTag it #progress.';
const POST = 'https://www.example.com/blog/progress-swap/';

test('makers are emailed the directions on the progress post day, once', async () => {
  const admin = await adminUser();
  const person = (name: string) => ({ ...US_ADDRESS, ...nameFields(`${name} ${run}`) });
  const dueToday = await createSwap(admin.api, `Progress today ${run}`, { makingDeadline: day(0) });
  const dueTomorrow = await createSwap(admin.api, `Progress tomorrow ${run}`, { makingDeadline: day(1) });

  const maker = await newMember('ppmaker', dueToday, person('Maker'));
  const recipient = await newMember('pprecipient', dueToday, person('Recipient'));
  const unpaired = await newMember('ppunpaired', dueToday, person('Unpaired'));
  const tomorrowMaker = await newMember('pptomorrow', dueTomorrow, person('Tomorrow'));
  const tomorrowRecipient = await newMember('pptomorrowr', dueTomorrow, person('Tomorrow recipient'));
  // Set the directions and the swap post after joining (with a post, joining needs `agreed`).
  for (const swapId of [dueToday, dueTomorrow]) {
    const swap = (await getJson(admin.api, `/api/swaps/${swapId}`)).swap;
    const { swapId: _id, makersPublishedAt: _p, progressPostEmailedAt: _e, shipReminderEmailedAt: _s, rulesQuestions: _q, ...body } = swap;
    const res = await admin.api.put(`/api/swaps/${swapId}`, { data: { ...body, rulesPostUrl: POST, progressPostDirections: `  ${DIRECTIONS}  ` } });
    expect(res.status(), await res.text()).toBe(200);
  }
  expect((await getJson(admin.api, `/api/swaps/${dueToday}`)).swap).toMatchObject({ progressPostDirections: DIRECTIONS, progressPostEmailedAt: null });
  expect((await assign(admin.api, dueToday, maker.userId, recipient.userId)).status()).toBe(200);
  expect((await assign(admin.api, dueTomorrow, tomorrowMaker.userId, tomorrowRecipient.userId)).status()).toBe(200);

  // Only admins (and Cloud Scheduler's signed token) can run it.
  expect((await maker.api.post('/api/jobs/progress-post-reminders', { data: {} })).status()).toBe(403);
  const outsider = await newUser('ppoutsider');
  expect((await outsider.api.post('/api/jobs/progress-post-reminders', { headers: { authorization: 'Bearer not-a-token' }, data: {} })).status()).toBe(403);

  const first = await admin.api.post('/api/jobs/progress-post-reminders', { data: {} });
  expect(first.status()).toBe(200);
  const result = (await first.json()) as JobResult;
  expect(result.day).toBe(day(0));
  expect(result.swaps.find((s) => s.swapId === dueToday)).toMatchObject({ makers: 1, queued: 1, alreadySent: 0, failed: 0 });
  expect(result.swaps.map((s) => s.swapId)).not.toContain(dueTomorrow);

  const [sent] = await progressEmails(maker, dueToday);
  expect(sent.subject).toBe(`Progress today ${run}: your progress post is due today`);
  expect(sent.body).toContain(`your progress post for the Progress today ${run} swap is due today. If you have already posted it, thank you!`);
  expect(sent.body).toContain(`Directions for your post:\n${DIRECTIONS}`);
  expect(sent.body).toContain(POST);
  // Not people who aren't making for anyone, nor makers in a swap due another day.
  expect(await progressEmails(recipient, dueToday)).toHaveLength(0);
  expect(await progressEmails(unpaired, dueToday)).toHaveLength(0);
  expect((await emails(tomorrowMaker)).filter((e) => e.kind === 'progress_post')).toHaveLength(0);
  expect((await getJson(admin.api, `/api/swaps/${dueToday}`)).swap.progressPostEmailedAt).toEqual(expect.any(String));

  // Running it again (a retry, or a second run that day) emails nobody twice.
  const again = (await (await admin.api.post('/api/jobs/progress-post-reminders', { data: {} })).json()) as JobResult;
  expect(again.swaps.find((s) => s.swapId === dueToday)).toMatchObject({ makers: 1, queued: 0, alreadySent: 1 });
  expect(await progressEmails(maker, dueToday)).toHaveLength(1);
});

test('only Cloud Tasks may call the email task route, not even an admin', async () => {
  const admin = await adminUser();
  const payload = { emailId: `publish_x_${run}`, userId: 'x', template: 'makers_published', swapId: 'x' };
  expect((await admin.api.post('/api/tasks/send-email', { data: payload })).status()).toBe(403);
  const forged = { data: payload, headers: { authorization: 'Bearer not-a-real-token' } };
  expect((await admin.api.post('/api/tasks/send-email', forged)).status()).toBe(403);
});
