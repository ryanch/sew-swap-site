import { expect, test } from '@playwright/test';
import { adminUser, checkInstagram, getJson, newUser, openDates, parseCsv, runId, US_ADDRESS, type User } from '../helpers/api';
import { SIGNUP_EXTRAS } from '../helpers/signup';

// A swap's rules check: managers write multiple-choice questions and mark the right answers; people
// must answer them right (and agree to the swap post, when there is one) to join. The answer key
// never reaches participants. The sign-up page is in swap-signup.spec.ts.

test.describe.configure({ mode: 'serial' });

const QUESTIONS = [
  { prompt: 'When do you mail your package?', choices: ['February 2', 'February 11'], correct: ['February 11'] },
  { prompt: 'Can you mail it early?', choices: ['Yes', 'No'], correct: ['No'] },
  // Any answer is fine.
  { prompt: 'Horses or duck?', choices: ['100 duck-size horses', '1 horse-size duck'], correct: ['100 duck-size horses', '1 horse-size duck'] },
];
const POST = 'https://www.example.com/blog/2026/12/maker-mat-swap/';

let admin: User;
let swapId: string;
let ids: string[];
const run = runId();

const create = (body: object) =>
  admin.api.post('/api/swaps', { data: { title: `Rules ${run}`, ...openDates(), ...body } });

test.beforeAll(async () => {
  admin = await adminUser();
  const res = await create({ rulesPostUrl: POST, rulesQuestions: QUESTIONS });
  expect(res.status()).toBe(201);
  swapId = (await res.json()).swap.swapId;
  ids = (await getJson(admin.api, `/api/swaps/${swapId}`)).swap.rulesQuestions.map((q: { id: string }) => q.id);
});

test.afterAll(async () => {
  await admin.api.dispose();
});

test('bad questions and post links are refused', async () => {
  const bad: [object, RegExp][] = [
    [{ rulesQuestions: [{ prompt: '', choices: ['a', 'b'], correct: ['a'] }] }, /needs a question/],
    [{ rulesQuestions: [{ prompt: 'Q', choices: ['a'], correct: ['a'] }] }, /two answers/],
    [{ rulesQuestions: [{ prompt: 'Q', choices: ['a', 'b'], correct: [] }] }, /right answer/],
    [{ rulesQuestions: [{ prompt: 'Q', choices: ['a', 'a'], correct: ['a'] }] }, /same answer/],
    [{ rulesPostUrl: 'javascript:alert(1)' }, /web address/],
  ];
  for (const [body, message] of bad) {
    const res = await create(body);
    expect(res.status(), JSON.stringify(body)).toBe(400);
    expect((await res.json()).error).toMatch(message);
  }
});

test('managers get the answer key; participants only get the questions', async () => {
  const managed = (await getJson(admin.api, `/api/swaps/${swapId}`)).swap;
  expect(managed.rulesPostUrl).toBe(POST);
  expect(managed.rulesQuestions).toEqual(QUESTIONS.map((q, i) => ({ id: ids[i], ...q })));

  const user = await newUser('rules-view');
  const seen = (await getJson(user.api, `/api/swaps/${swapId}`)).swap;
  expect(seen.rulesQuestions).toEqual(QUESTIONS.map(({ correct: _key, ...q }, i) => ({ id: ids[i], ...q })));
  // Lists don't carry the questions at all.
  const listed = (await getJson(user.api, '/api/swaps')).swaps.find((s: { swapId: string }) => s.swapId === swapId);
  expect(listed.rulesQuestions).toBeUndefined();
  await user.api.dispose();
});

test('wrong or missing answers are named; right answers and the agreement let them join', async () => {
  const user = await newUser('rules-join');
  await checkInstagram(user.api);
  const join = (body: object) =>
    user.api.put(`/api/swaps/${swapId}/membership`, { data: { address: US_ADDRESS, ...SIGNUP_EXTRAS, ...body } });
  const right = { [ids[0]]: 'February 11', [ids[1]]: 'No', [ids[2]]: '1 horse-size duck' };

  const wrong = await join({ rules: { ...right, [ids[0]]: 'February 2', [ids[2]]: 'a horse' }, agreed: true });
  expect(wrong.status()).toBe(400);
  expect(await wrong.json()).toEqual({ error: expect.stringMatching(/aren't right/), wrongRules: [ids[0], ids[2]] });
  const missing = await join({ rules: { [ids[1]]: 'No' }, agreed: true });
  expect((await missing.json()).wrongRules).toEqual([ids[0], ids[2]]);

  const unagreed = await join({ rules: right });
  expect(unagreed.status()).toBe(400);
  expect((await unagreed.json()).error).toMatch(/agree to the rules/);
  expect((await getJson(admin.api, `/api/swaps/${swapId}/members`)).total).toBe(0);

  expect((await join({ rules: right, agreed: true })).status()).toBe(200);
  const { member } = await getJson(admin.api, `/api/swaps/${swapId}/members/${user.userId}`);
  expect(member.rulesAnswers).toEqual(right);
  expect(member.agreedToRulesAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

  // The CSV has a column per question, then whether they agreed.
  const [header, row] = parseCsv(await (await admin.api.get(`/api/swaps/${swapId}/export.csv`)).text());
  expect(header.slice(-4)).toEqual([...QUESTIONS.map((q) => `Rules: ${q.prompt}`), 'Agreed to rules']);
  expect(row.slice(-4)).toEqual(['February 11', 'No', '1 horse-size duck', 'Yes']);
  await user.api.dispose();
});

test('a swap without questions or a post link needs neither', async () => {
  const res = await create({});
  const plainId = (await res.json()).swap.swapId;
  expect((await getJson(admin.api, `/api/swaps/${plainId}`)).swap).toMatchObject({ rulesPostUrl: null, rulesQuestions: [] });
  const user = await newUser('rules-none');
  await checkInstagram(user.api);
  expect((await user.api.put(`/api/swaps/${plainId}/membership`, { data: { address: US_ADDRESS, ...SIGNUP_EXTRAS } })).status()).toBe(200);
  await user.api.dispose();
});

test('editing keeps question ids, so answers already given still line up', async () => {
  const current = (await getJson(admin.api, `/api/swaps/${swapId}`)).swap;
  const { swapId: _id, makersPublishedAt: _p, ...body } = current;
  // Reorder and reword: the ids follow their questions.
  const edited = [{ ...current.rulesQuestions[1], prompt: 'Early?' }, current.rulesQuestions[0], current.rulesQuestions[2]];
  expect((await admin.api.put(`/api/swaps/${swapId}`, { data: { ...body, rulesQuestions: edited } })).status()).toBe(200);
  const after = (await getJson(admin.api, `/api/swaps/${swapId}`)).swap.rulesQuestions;
  expect(after.map((q: { id: string }) => q.id)).toEqual([ids[1], ids[0], ids[2]]);
  expect(after[0].prompt).toBe('Early?');
});
