import { expect, test } from '@playwright/test';
import { adminUser, assign, createSwap, getJson, newMember, newUser, parseCsv, runId, US_ADDRESS, type User } from '../helpers/api';
import { listEmailIds, uniqueEmail, waitForEmail } from '../helpers/mailpit';
import { nameFields } from '../helpers/signup';

// Helpers: invitations, accepting, and what a helper may see and do (their pods only, no skill,
// no pairing). The pages are in helpers.spec.ts.

test.describe.configure({ mode: 'serial' });

let admin: User;
let swapId: string;
const run = runId();
const KEYS = ['a', 'b', 'c', 'd', 'e'] as const;
type Key = (typeof KEYS)[number];
const p = {} as Record<Key, User>;
let helper: User;
let p1: string;
let p2: string;

const uid = (...keys: Key[]) => keys.map((k) => p[k].userId);
const createPod = async (name: string) => (await (await admin.api.post(`/api/swaps/${swapId}/pods`, { data: { name } })).json()).pod.podId as string;
const move = (podId: string, userIds: string[]) => admin.api.put(`/api/swaps/${swapId}/pods/${podId}/members`, { data: { userIds } });
const invite = (data: object, as = admin) => as.api.post(`/api/swaps/${swapId}/helper-invites`, { data });

/** Invites `email` and returns the token from the email it gets. */
async function inviteAndToken(email: string, data: object) {
  const before = await listEmailIds(email);
  const res = await invite({ ...data });
  expect(res.status(), JSON.stringify(await res.json())).toBe(201);
  const mail = await waitForEmail(email, /would you help with a pod/, { excludeIds: before });
  return /\/helper-invite\/([\w-]+)/.exec(mail.text)![1];
}

const accept = (user: User, token: string) => user.api.post(`/api/helper-invites/${token}/accept`, { data: {} });
const helperPods = async (userId: string) => {
  const { helpers } = await getJson(admin.api, `/api/swaps/${swapId}/helpers`);
  return helpers.find((h: { userId: string }) => h.userId === userId)?.pods.map((x: { podId: string }) => x.podId).sort();
};

test.beforeAll(async () => {
  admin = await adminUser();
  swapId = await createSwap(admin.api, `Helper data ${run}`);
  for (const k of KEYS) p[k] = await newMember(`help${k}`, swapId, { ...US_ADDRESS, ...nameFields(`Helped ${k.toUpperCase()}${run}`) });
  helper = await newUser('helper');
  p1 = await createPod('One');
  p2 = await createPod('Two');
  await move(p1, uid('a', 'b', 'e'));
  await move(p2, uid('c'));
  await admin.api.patch(`/api/swaps/${swapId}/members/${p.a.userId}`, { data: { skillLevel: 4 } });
  for (const [m, r] of [['a', 'b'], ['b', 'a'], ['c', 'a']] as [Key, Key][]) {
    expect((await assign(admin.api, swapId, p[m].userId, p[r].userId)).status()).toBe(200);
  }
});

test.afterAll(async () => {
  await Promise.all([admin.api.dispose(), helper.api.dispose(), ...Object.values(p).map((u) => u.api.dispose())]);
});

test('an invite by email makes someone a helper only once they accept', async () => {
  expect((await helper.api.get(`/api/swaps/${swapId}/members`)).status()).toBe(403);
  const token = await inviteAndToken(helper.email, { email: helper.email.toUpperCase(), podIds: [p1] });
  expect((await helper.api.get(`/api/swaps/${swapId}/members`)).status()).toBe(403);

  const pending = await getJson(admin.api, `/api/swaps/${swapId}/helpers`);
  expect(pending.helpers).toEqual([]);
  expect(pending.invites).toEqual([expect.objectContaining({ email: helper.email, status: 'pending', pods: [{ podId: p1, name: 'One' }] })]);

  const view = await getJson(helper.api, `/api/helper-invites/${token}`);
  expect(view).toMatchObject({ swap: { swapId }, pods: [{ podId: p1, name: 'One' }], status: 'pending', acceptedByYou: false });

  expect((await accept(helper, token)).status()).toBe(200);
  // Accepting twice is fine for the same person; anyone else is refused.
  expect((await accept(helper, token)).status()).toBe(200);
  expect((await accept(p.d, token)).status()).toBe(409);
  expect(await helperPods(helper.userId)).toEqual([p1]);
  expect((await getJson(admin.api, `/api/swaps/${swapId}/helpers`)).invites).toEqual([]);

  const mine = await getJson(helper.api, '/api/me/swaps');
  expect(mine.helping).toEqual([expect.objectContaining({ swapId, podCount: 1 })]);
  expect((await getJson(helper.api, `/api/swaps/${swapId}`)).helperPods).toEqual([p1]);
  expect((await getJson(helper.api, `/api/me/helping/${swapId}`)).pods).toEqual([{ podId: p1, name: 'One', count: 3 }]);

  // Inviting a helper again is refused: change their pods instead.
  expect((await invite({ email: helper.email, podIds: [p2] })).status()).toBe(409);
});

test('helpers see only their pods, without skill', async () => {
  const page = await getJson(helper.api, `/api/swaps/${swapId}/members`);
  expect(page.access).toEqual({ role: 'helper', podIds: [p1] });
  expect(page.members.map((m: { userId: string }) => m.userId).sort()).toEqual(uid('a', 'b', 'e').sort());
  for (const m of page.members) expect(m).not.toHaveProperty('skillLevel');
  const a = page.members.find((m: { userId: string }) => m.userId === p.a.userId);
  // Someone outside their pods still shows up as a partner.
  expect(a.madeBy.map((x: { userId: string }) => x.userId).sort()).toEqual(uid('b', 'c').sort());

  expect((await helper.api.get(`/api/swaps/${swapId}/members?pod=${p2}`)).status()).toBe(400);
  expect((await helper.api.get(`/api/swaps/${swapId}/members?skill=4`)).status()).toBe(400);
  expect((await helper.api.get(`/api/swaps/${swapId}/members/${p.c.userId}`)).status()).toBe(404);
  const detail = await getJson(helper.api, `/api/swaps/${swapId}/members/${p.a.userId}`);
  expect(detail.member.address).toBeTruthy();
  // Helpers see the phone and preferences, like managers.
  expect([detail.member.phone, detail.member.about.favoriteTreat, detail.member.shipsInternationally]).toEqual(['+1 201 555 0123', 'Fudge', true]);
  expect(detail.member).not.toHaveProperty('skillLevel');
  expect((await getJson(helper.api, `/api/swaps/${swapId}/pods`)).pods).toEqual([{ podId: p1, name: 'One', count: 3 }]);

  const csv = parseCsv(await (await helper.api.get(`/api/swaps/${swapId}/export.csv`)).text());
  expect(csv[0]).not.toContain('Skill level');
  expect(csv.length).toBe(4);
});

test('helpers cannot rate skill, pair, change pods, publish or manage helpers', async () => {
  const api = helper.api;
  const statuses = await Promise.all([
    api.patch(`/api/swaps/${swapId}/members/${p.a.userId}`, { data: { skillLevel: 1 } }),
    api.put(`/api/swaps/${swapId}/assignments/${p.e.userId}/${p.a.userId}`, { data: {} }),
    api.delete(`/api/swaps/${swapId}/assignments/${p.a.userId}/${p.b.userId}`),
    api.post(`/api/swaps/${swapId}/pods/${p1}/auto-assign`, { data: {} }),
    api.post(`/api/swaps/${swapId}/pods`, { data: { name: 'Mine' } }),
    api.patch(`/api/swaps/${swapId}/pods/${p1}`, { data: { name: 'Renamed' } }),
    api.delete(`/api/swaps/${swapId}/pods/${p1}`),
    api.put(`/api/swaps/${swapId}/pods/${p1}/members`, { data: { userIds: uid('d') } }),
    api.post(`/api/swaps/${swapId}/pods/${p1}/split`, { data: { size: 2 } }),
    api.get(`/api/swaps/${swapId}/publish`),
    api.post(`/api/swaps/${swapId}/publish`, { data: { confirm: true } }),
    api.get(`/api/swaps/${swapId}/helpers`),
    api.get(`/api/swaps/${swapId}/helper-candidates?q=help`),
    api.post(`/api/swaps/${swapId}/helper-invites`, { data: { email: uniqueEmail('x'), podIds: [p1] } }),
    api.delete(`/api/swaps/${swapId}/helpers/${helper.userId}`),
  ]);
  expect(statuses.map((r) => r.status())).toEqual(statuses.map(() => 403));
});

test('a helper who is also a participant never sees who makes for them', async () => {
  // Candidates are this swap's participants only.
  const found = await getJson(admin.api, `/api/swaps/${swapId}/helper-candidates?q=${encodeURIComponent(`Helped B${run}`)}`);
  expect(found.people.map((x: { userId: string }) => x.userId)).toEqual(uid('b'));
  const none = await getJson(admin.api, `/api/swaps/${swapId}/helper-candidates?q=${encodeURIComponent(helper.email)}`);
  expect(none.people).toEqual([]);

  const token = await inviteAndToken(p.b.email, { userId: p.b.userId, podIds: [p1] });
  expect((await accept(p.b, token)).status()).toBe(200);
  const page = await getJson(p.b.api, `/api/swaps/${swapId}/members`);
  const row = (k: Key) => page.members.find((m: { userId: string }) => m.userId === p[k].userId);
  expect(row('b').madeBy).toEqual([]);
  expect(row('b').makingFor.map((x: { userId: string }) => x.userId)).toEqual(uid('a'));
  expect(row('a').makingFor).toEqual([]);
  // The manager still sees everything.
  expect((await getJson(admin.api, `/api/swaps/${swapId}/members/${p.b.userId}`)).member.madeBy).toHaveLength(1);
});

test('helpers remind only people in their pods', async () => {
  expect((await helper.api.post(`/api/swaps/${swapId}/reminders`, { data: { userIds: uid('a') } })).status()).toBe(409);
  expect((await admin.api.post(`/api/swaps/${swapId}/publish`, { data: { confirm: true } })).status()).toBe(200);
  const res = await helper.api.post(`/api/swaps/${swapId}/reminders`, { data: { userIds: uid('a', 'c') } });
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ queued: 1, skippedNotYours: 1 });
});

test('invites can be revoked, and re-inviting an email replaces the old link', async () => {
  const email = uniqueEmail('revoked');
  const first = await inviteAndToken(email, { email, podIds: [p2] });
  const second = await inviteAndToken(email, { email, podIds: [p2] });
  const someone = await newUser('revoked');
  expect((await accept(someone, first)).status()).toBe(410);

  const { invites } = await getJson(admin.api, `/api/swaps/${swapId}/helpers`);
  expect(invites.filter((i: { email: string }) => i.email === email)).toHaveLength(1);
  const inviteId = invites.find((i: { email: string }) => i.email === email).inviteId;
  expect((await admin.api.delete(`/api/swaps/${swapId}/helper-invites/${inviteId}`)).status()).toBe(204);
  expect((await getJson(someone.api, `/api/helper-invites/${second}`)).status).toBe('revoked');
  expect((await accept(someone, second)).status()).toBe(410);
  await someone.api.dispose();

  expect((await invite({ podIds: [p1] })).status()).toBe(400);
  expect((await invite({ email: 'not-an-email', podIds: [p1] })).status()).toBe(400);
  expect((await invite({ email: uniqueEmail('x'), podIds: ['nope'] })).status()).toBe(404);
  expect((await invite({ userId: helper.userId, podIds: [p1] })).status()).toBe(404);
});

test("deleting or splitting a pod updates helpers' pods; removing a helper ends access", async () => {
  expect((await admin.api.put(`/api/swaps/${swapId}/helpers/${helper.userId}`, { data: { podIds: [p1, p2] } })).status()).toBe(200);
  expect(await helperPods(helper.userId)).toEqual([p1, p2].sort());

  expect((await admin.api.delete(`/api/swaps/${swapId}/pods/${p2}`)).status()).toBe(204);
  expect(await helperPods(helper.userId)).toEqual([p1]);

  const split = await admin.api.post(`/api/swaps/${swapId}/pods/${p1}/split`, { data: { size: 2 } });
  const made = (await split.json()).pods.map((x: { podId: string }) => x.podId).sort();
  expect(made).toHaveLength(2);
  expect(await helperPods(helper.userId)).toEqual(made);
  const seen = await getJson(helper.api, `/api/swaps/${swapId}/members`);
  expect(seen.total).toBe(3);

  expect((await admin.api.delete(`/api/swaps/${swapId}/helpers/${helper.userId}`)).status()).toBe(204);
  expect((await helper.api.get(`/api/swaps/${swapId}/members`)).status()).toBe(403);
  expect((await getJson(helper.api, '/api/me/swaps')).helping).toEqual([]);
});

test('deleting the swap removes its invitations', async () => {
  const email = uniqueEmail('gone');
  const token = await inviteAndToken(email, { email, podIds: ['default'] });
  const swap = await getJson(admin.api, `/api/swaps/${swapId}`);
  expect((await admin.api.delete(`/api/swaps/${swapId}`, { data: { confirmTitle: swap.swap.title } })).status()).toBe(204);
  expect((await p.d.api.get(`/api/helper-invites/${token}`)).status()).toBe(404);
});
