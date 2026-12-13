import { expect, test } from '@playwright/test';
import { adminUser, assign, createSwap, day, getJson, newMember, newUser, parseCsv, runId, US_ADDRESS, type User } from '../helpers/api';
import { listEmailIds, uniqueEmail, waitForEmail } from '../helpers/mailpit';
import { nameFields } from '../helpers/signup';

// Super helpers: helpers who run the whole swap like a manager, except deleting it. Regular
// helpers are in data-helpers.spec.ts.

test.describe.configure({ mode: 'serial' });

let admin: User;
let swapId: string;
const run = runId();
let a: User;
let b: User;
let boss: User; // invited as a super helper
let regular: User; // a regular helper, promoted and demoted
let pod: string;

const helpers = async () => (await getJson(admin.api, `/api/swaps/${swapId}/helpers`)).helpers as { userId: string; super: boolean; pods: { podId: string }[] }[];
const accept = (user: User, token: string) => user.api.post(`/api/helper-invites/${token}/accept`, { data: {} });

/** Invites `user` and returns the token from the email they get. */
async function inviteAndToken(user: User, data: object, subject: RegExp) {
  const before = await listEmailIds(user.email);
  const res = await admin.api.post(`/api/swaps/${swapId}/helper-invites`, { data: { email: user.email, ...data } });
  expect(res.status(), JSON.stringify(await res.json())).toBe(201);
  const mail = await waitForEmail(user.email, subject, { excludeIds: before });
  return /\/helper-invite\/([\w-]+)/.exec(mail.text)![1];
}

test.beforeAll(async () => {
  admin = await adminUser();
  swapId = await createSwap(admin.api, `Super helper data ${run}`);
  a = await newMember('supa', swapId, { ...US_ADDRESS, ...nameFields(`Super A${run}`) });
  b = await newMember('supb', swapId, { ...US_ADDRESS, ...nameFields(`Super B${run}`) });
  boss = await newUser('superhelper');
  regular = await newUser('reghelper');
  pod = (await (await admin.api.post(`/api/swaps/${swapId}/pods`, { data: { name: 'One' } })).json()).pod.podId;
  await admin.api.patch(`/api/swaps/${swapId}/members/${a.userId}`, { data: { skillLevel: 3 } });
});

test.afterAll(async () => {
  await Promise.all([admin, a, b, boss, regular].map((u) => u.api.dispose()));
});

test('a super invite needs no pods and gives manager access once accepted', async () => {
  // Regular invites still need pods.
  expect((await admin.api.post(`/api/swaps/${swapId}/helper-invites`, { data: { email: boss.email } })).status()).toBe(400);

  const token = await inviteAndToken(boss, { super: true }, /would you help run this swap/);
  expect((await boss.api.get(`/api/swaps/${swapId}/members`)).status()).toBe(403);
  expect((await getJson(admin.api, `/api/swaps/${swapId}/helpers`)).invites).toEqual([expect.objectContaining({ email: boss.email, super: true, pods: [] })]);
  expect(await getJson(boss.api, `/api/helper-invites/${token}`)).toMatchObject({ super: true, pods: [], status: 'pending' });

  expect((await accept(boss, token)).status()).toBe(200);
  expect(await helpers()).toEqual([expect.objectContaining({ userId: boss.userId, super: true, pods: [] })]);

  const page = await getJson(boss.api, `/api/swaps/${swapId}/members`);
  expect(page.access).toEqual({ role: 'manager' });
  expect(page.members.find((m: { userId: string }) => m.userId === a.userId).skillLevel).toBe(3);
  expect(parseCsv(await (await boss.api.get(`/api/swaps/${swapId}/export.csv`)).text())[0]).toContain('Skill level');

  const detail = await getJson(boss.api, `/api/swaps/${swapId}`);
  expect(detail).toMatchObject({ canEdit: true, canDelete: false, helperPods: null });
  const mine = await getJson(boss.api, '/api/me/swaps');
  expect(mine.owned.map((s: { swapId: string }) => s.swapId)).toEqual([swapId]);
  expect(mine.helping).toEqual([]);
  // They see sign-up counts in the swap list, like a manager.
  const listed = (await getJson(boss.api, '/api/swaps')).swaps.find((s: { swapId: string }) => s.swapId === swapId);
  expect(listed.swapperCount).toBe(2);
});

test('super helpers rate skill, pair, change pods, publish, edit the swap and manage helpers', async () => {
  const api = boss.api;
  expect((await api.patch(`/api/swaps/${swapId}/members/${b.userId}`, { data: { skillLevel: 2 } })).status()).toBe(200);
  expect((await assign(api, swapId, a.userId, b.userId)).status()).toBe(200);
  expect((await assign(api, swapId, b.userId, a.userId)).status()).toBe(200);
  const extra = await api.post(`/api/swaps/${swapId}/pods`, { data: { name: 'Two' } });
  expect(extra.status()).toBe(201);
  expect((await api.put(`/api/swaps/${swapId}/pods/${pod}/members`, { data: { userIds: [a.userId, b.userId] } })).status()).toBe(200);
  const body = { title: `Super helper data ${run}`, description: 'Edited by a super helper.', signUpOpens: day(-2), signUpCloses: day(2), partnersAnnounced: day(7), makingDeadline: day(30), shipBy: day(35) };
  expect((await api.put(`/api/swaps/${swapId}`, { data: body })).status()).toBe(200);

  // Inviting a regular helper, and seeing the list.
  const before = await listEmailIds(regular.email);
  expect((await api.post(`/api/swaps/${swapId}/helper-invites`, { data: { email: regular.email, podIds: [pod] } })).status()).toBe(201);
  const mail = await waitForEmail(regular.email, /would you help with a pod/, { excludeIds: before });
  expect((await accept(regular, /\/helper-invite\/([\w-]+)/.exec(mail.text)![1])).status()).toBe(200);
  expect((await api.get(`/api/swaps/${swapId}/helpers`)).status()).toBe(200);

  expect((await api.post(`/api/swaps/${swapId}/publish`, { data: { confirm: true } })).status()).toBe(200);

  // But not deleting the swap.
  expect((await api.delete(`/api/swaps/${swapId}`, { data: { confirmTitle: body.title } })).status()).toBe(403);
});

test('a helper can be promoted to super and demoted back to their pods', async () => {
  expect((await getJson(regular.api, `/api/swaps/${swapId}/members`)).access).toEqual({ role: 'helper', podIds: [pod] });

  expect((await boss.api.put(`/api/swaps/${swapId}/helpers/${regular.userId}`, { data: { super: true } })).status()).toBe(200);
  expect((await getJson(regular.api, `/api/swaps/${swapId}/members`)).access).toEqual({ role: 'manager' });
  // Their pods are kept, so demoting needs none.
  expect((await boss.api.put(`/api/swaps/${swapId}/helpers/${regular.userId}`, { data: { super: false } })).status()).toBe(200);
  expect((await getJson(regular.api, `/api/swaps/${swapId}/members`)).access).toEqual({ role: 'helper', podIds: [pod] });

  // A super helper with no pods can't be demoted without some.
  expect((await admin.api.put(`/api/swaps/${swapId}/helpers/${boss.userId}`, { data: { super: false } })).status()).toBe(400);
  expect((await admin.api.put(`/api/swaps/${swapId}/helpers/${boss.userId}`, { data: {} })).status()).toBe(400);
  expect((await helpers()).find((h) => h.userId === boss.userId)?.super).toBe(true);
});

test('a super invite promotes an existing helper who accepts it, keeping their pods', async () => {
  // Inviting an existing helper by their own email is refused: promote them instead.
  expect((await admin.api.post(`/api/swaps/${swapId}/helper-invites`, { data: { email: regular.email, super: true } })).status()).toBe(409);
  // But whoever opens a link can accept it, so a helper can take a super invite sent elsewhere.
  const email = uniqueEmail('superlink');
  const before = await listEmailIds(email);
  expect((await admin.api.post(`/api/swaps/${swapId}/helper-invites`, { data: { email, super: true } })).status()).toBe(201);
  const mail = await waitForEmail(email, /would you help run this swap/, { excludeIds: before });
  expect((await accept(regular, /\/helper-invite\/([\w-]+)/.exec(mail.text)![1])).status()).toBe(200);
  const h = (await helpers()).find((x) => x.userId === regular.userId)!;
  expect(h.super).toBe(true);
  expect(h.pods.map((x) => x.podId)).toEqual([pod]);
});

test('removing a super helper ends their access, and the manager can still delete the swap', async () => {
  expect((await admin.api.delete(`/api/swaps/${swapId}/helpers/${boss.userId}`)).status()).toBe(204);
  expect((await boss.api.get(`/api/swaps/${swapId}/members`)).status()).toBe(403);
  expect((await getJson(boss.api, `/api/swaps/${swapId}`)).canEdit).toBe(false);
  const { swap } = await getJson(admin.api, `/api/swaps/${swapId}`);
  expect((await admin.api.delete(`/api/swaps/${swapId}`, { data: { confirmTitle: swap.title } })).status()).toBe(204);
});
