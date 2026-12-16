import { expect, test } from '@playwright/test';
import { adminUser, checkInstagram, createSwap, getJson, newUser, postLink, runId, US_ADDRESS, uniqueHandle, type User } from '../helpers/api';
import { nameFields, SIGNUP_EXTRAS } from '../helpers/signup';

// What's saved per person (UserProfiles and InstagramChecks): the profile shared by every swap,
// and the Instagram check rate limits. The sign-up page is in swap-signup.spec.ts.

// Compose sets INSTAGRAM_CHECK_MIN_SECONDS to 2; 15 checks an hour is fixed.
const MIN_GAP_MS = 2_100;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const check = (u: User, input: string, handle?: string) => u.api.post('/api/me/instagram/check', { data: { input, handle } });
const profile = async (u: User) => getJson(u.api, '/api/me/profile');

let admin: User;
const run = runId();

test.beforeAll(async () => {
  admin = await adminUser();
});

test.afterAll(async () => {
  await admin.api.dispose();
});

test("a new person has an empty profile; a passing check saves the post's owner and the tidied link", async () => {
  const user = await newUser('profile-new');
  expect(await profile(user)).toEqual({
    email: user.email,
    address: null,
    phone: null,
    shipsInternationally: null,
    experience: null,
    about: null,
    instagram: null,
  });

  const handle = uniqueHandle('jo');
  const input = `instagram.com/${handle}/p/${handle}?igsh=abc123`;
  const postUrl = `https://www.instagram.com/p/${handle}/`;
  const res = await check(user, input);
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ input, postUrl, handle, result: 'public', retryAfterSeconds: 2 });
  const saved = await profile(user);
  expect(saved.address).toBeNull();
  expect(saved.instagram).toEqual({
    handle,
    postUrl,
    result: 'public',
    checkedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
    current: true,
  });
  await user.api.dispose();
});

test('checks must be a couple of seconds apart, and a link that is not valid is not counted', async () => {
  const user = await newUser('profile-gap');
  await checkInstagram(user.api);

  const tooSoon = await check(user, postLink(uniqueHandle()));
  expect(tooSoon.status()).toBe(429);
  const body = await tooSoon.json();
  expect(body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  expect(body.retryAfterSeconds).toBeLessThanOrEqual(2);
  expect(tooSoon.headers()['retry-after']).toBe(String(body.retryAfterSeconds));
  // A bad link, or a bad fallback name, is refused before the rate limit, and doesn't use up a check.
  const name = await check(user, 'https://www.instagram.com/jane/');
  expect(name.status()).toBe(400);
  expect((await name.json()).error).toMatch(/We need a link to one of your posts/);
  expect((await check(user, 'not a link!')).status()).toBe(400);
  expect((await check(user, postLink(uniqueHandle('unknown')), 'not a handle!')).status()).toBe(400);

  await wait(MIN_GAP_MS);
  const handle = uniqueHandle('later');
  expect((await check(user, postLink(handle))).status()).toBe(200);
  // The refused check didn't change what's saved.
  expect((await profile(user)).instagram.handle).toBe(handle);
  await user.api.dispose();
});

test('each result is saved: a failed check clears the handle but keeps the address', async () => {
  const user = await newUser('profile-results');
  const swapId = await createSwap(admin.api, `Profile results ${run}`);
  await checkInstagram(user.api);
  expect((await user.api.put(`/api/swaps/${swapId}/membership`, { data: { address: US_ADDRESS, ...SIGNUP_EXTRAS } })).status()).toBe(200);

  // A post Instagram won't show us asks for the name, and changes nothing until it's sent.
  await wait(MIN_GAP_MS);
  const blocked = await check(user, postLink(uniqueHandle('unknown')));
  expect(await blocked.json()).toMatchObject({ handle: null, result: 'needs_handle' });
  expect((await profile(user)).instagram).toMatchObject({ result: 'public' });

  // With the name, an unreadable post falls back to checking the name. A private account's post can't be read at all.
  const results: [string, { handle: string; result: string } | null][] = [];
  for (const prefix of ['exists', 'unknown', 'private', 'public', 'nosuch']) {
    await wait(MIN_GAP_MS);
    const handle = uniqueHandle(prefix);
    const res = await check(user, postLink(handle), handle);
    expect(res.status()).toBe(200);
    expect((await res.json()).result).toBe(prefix === 'exists' || prefix === 'unknown' || prefix === 'public' ? prefix : 'not_found');
    const { instagram, address } = await profile(user);
    expect(address).toEqual(US_ADDRESS);
    results.push([prefix, instagram && { handle: instagram.handle === handle ? 'same' : instagram.handle, result: instagram.result }]);
  }
  expect(results).toEqual([
    ['exists', { handle: 'same', result: 'exists' }],
    ['unknown', { handle: 'same', result: 'unknown' }],
    ['private', null],
    ['public', { handle: 'same', result: 'public' }],
    ['nosuch', null],
  ]);
  // The manager sees the handle cleared too.
  const { member } = await getJson(admin.api, `/api/swaps/${swapId}/members/${user.userId}`);
  expect([member.instagramHandle, member.instagramConfirmed]).toEqual([null, false]);
  await user.api.dispose();
});

test('one profile is shared by every swap: it prefills the next sign-up, and changing it changes it everywhere', async () => {
  const user = await newUser('profile-shared');
  const first = await createSwap(admin.api, `Profile first ${run}`);
  const second = await createSwap(admin.api, `Profile second ${run}`);
  const handle = await checkInstagram(user.api, uniqueHandle('shared'));
  const home = { ...US_ADDRESS, ...nameFields(`Shared ${run}`), line2: 'Unit 1' };
  expect((await user.api.put(`/api/swaps/${first}/membership`, { data: { address: home, ...SIGNUP_EXTRAS } })).status()).toBe(200);

  // The sign-up page for the next swap gets everything back, and joining needs no new check.
  const saved = await profile(user);
  expect(saved).toEqual({
    email: user.email,
    address: home,
    phone: { country: 'US', number: '(201) 555-0123' },
    shipsInternationally: true,
    experience: SIGNUP_EXTRAS.experience,
    about: { ...SIGNUP_EXTRAS.about, pinterestUrl: null },
    instagram: { handle, postUrl: `https://www.instagram.com/p/${handle}/`, result: 'public', checkedAt: expect.any(String), current: true },
  });
  expect((await user.api.put(`/api/swaps/${second}/membership`, { data: { address: saved.address, ...SIGNUP_EXTRAS } })).status()).toBe(200);

  // A new address given when joining (or re-joining) one swap is what every swap's manager sees.
  const moved = { ...nameFields(`Moved ${run}`), line1: '2 Rue Neuve', line2: '', city: 'Paris', region: '', postalCode: '75001', country: 'FR' };
  expect((await user.api.put(`/api/swaps/${second}/membership`, { data: { address: moved, ...SIGNUP_EXTRAS } })).status()).toBe(200);
  for (const swapId of [first, second]) {
    const { member } = await getJson(admin.api, `/api/swaps/${swapId}/members/${user.userId}`);
    expect(member.address, swapId).toEqual(moved);
    expect(member.name).toBe(`Moved ${run}`);
    expect(member.instagramHandle).toBe(handle);
  }
  expect((await getJson(admin.api, `/api/swaps/${first}/members?country=FR`)).total).toBe(1);
  await user.api.dispose();
});

test('at most 15 checks an hour, passing or not', async () => {
  test.setTimeout(120_000);
  const user = await newUser('profile-hourly');
  for (let i = 0; i < 15; i++) {
    if (i) await wait(MIN_GAP_MS);
    const res = await check(user, postLink(uniqueHandle(i % 3 === 0 ? 'nosuch' : 'hourly')));
    expect(res.status(), `check ${i + 1}`).toBe(200);
  }
  await wait(MIN_GAP_MS);
  const limited = await check(user, postLink(uniqueHandle('hourly')));
  expect(limited.status()).toBe(429);
  const { retryAfterSeconds } = await limited.json();
  // About an hour from the first check.
  expect(retryAfterSeconds).toBeGreaterThan(3500);
  expect(retryAfterSeconds).toBeLessThanOrEqual(3600);
  // Someone else isn't affected.
  const other = await newUser('profile-hourly-other');
  expect((await check(other, postLink(uniqueHandle()))).status()).toBe(200);
  await Promise.all([user.api.dispose(), other.api.dispose()]);
});

test('joining needs a phone number, a favorite treat and an answer about shipping internationally', async () => {
  const user = await newUser('profile-extras');
  const swapId = await createSwap(admin.api, `Profile extras ${run}`);
  await checkInstagram(user.api);
  const join = (extra: object) =>
    user.api.put(`/api/swaps/${swapId}/membership`, { data: { address: US_ADDRESS, ...SIGNUP_EXTRAS, ...extra } });
  const refused: [object, RegExp][] = [
    [{ phone: undefined }, /enter your phone number/],
    [{ phone: { country: 'US', number: '' } }, /enter your phone number/],
    [{ phone: { country: 'US', number: '555-0123' } }, /check your phone number/],
    [{ phone: { country: 'US', number: '07400 123456' } }, /check your phone number/],
    [{ phone: '2015550123' }, /enter your phone number/],
    [{ about: { ...SIGNUP_EXTRAS.about, favoriteTreat: '   ' } }, /sweet treats/],
    [{ about: { ...SIGNUP_EXTRAS.about, favoriteTreat: 'x'.repeat(101) } }, /under 100/],
    [{ shipsInternationally: undefined }, /ship internationally/],
    [{ shipsInternationally: 'yes' }, /ship internationally/],
  ];
  for (const [extra, message] of refused) {
    const res = await join(extra);
    expect(res.status(), JSON.stringify(extra)).toBe(400);
    expect((await res.json()).error).toMatch(message);
  }
  expect((await getJson(admin.api, `/api/swaps/${swapId}/members`)).total).toBe(0);

  // A UK mobile with +44 works with a US address, and its own country is what's saved.
  const ok = await join({
    phone: { country: 'US', number: '+44 7400 123456' },
    about: { ...SIGNUP_EXTRAS.about, favoriteTreat: '  Lemon   drizzle ' },
    shipsInternationally: false,
  });
  expect(ok.status()).toBe(200);
  const saved = await profile(user);
  expect([saved.phone, saved.about.favoriteTreat, saved.shipsInternationally]).toEqual([
    { country: 'GB', number: '07400 123456' },
    'Lemon drizzle',
    false,
  ]);
  const { member } = await getJson(admin.api, `/api/swaps/${swapId}/members/${user.userId}`);
  expect([member.phone, member.about.favoriteTreat, member.shipsInternationally]).toEqual(['+44 7400 123456', 'Lemon drizzle', false]);
  await user.api.dispose();
});

test('joining needs the experience, volunteer and About-you answers; Pinterest and sewing machine are optional', async () => {
  const user = await newUser('profile-about');
  const swapId = await createSwap(admin.api, `Profile about ${run}`);
  await checkInstagram(user.api);
  const join = (extra: object) =>
    user.api.put(`/api/swaps/${swapId}/membership`, { data: { address: US_ADDRESS, ...SIGNUP_EXTRAS, ...extra } });
  const x = SIGNUP_EXTRAS.experience;
  const a = SIGNUP_EXTRAS.about;
  const refused: [object, RegExp][] = [
    [{ experience: undefined }, /other online swaps/],
    [{ experience: { ...x, otherSwaps: ' ' } }, /other online swaps/],
    [{ experience: { ...x, comfortableTechniques: 'yes' } }, /binding/],
    [{ experience: { ...x, styles: [] } }, /at least one style/],
    [{ experience: { ...x, styles: ['goth'] } }, /isn't one of the styles/],
    [{ experience: { ...x, styles: ['other'], styleOther: '' } }, /other style/],
    [{ volunteer: undefined }, /Swap Guardian/],
    [{ volunteer: { guardian: true } }, /Swap Angel/],
    [{ about: undefined }, /fabric designers/],
    [{ about: { ...a, pets: '' } }, /pets/],
    [{ about: { ...a, dislikes: 'x'.repeat(301) } }, /under 300/],
    [{ about: { ...a, pinterest: 'https://evil.example/board' } }, /Pinterest/],
  ];
  for (const [extra, message] of refused) {
    const res = await join(extra);
    expect(res.status(), JSON.stringify(extra)).toBe(400);
    expect((await res.json()).error).toMatch(message);
  }
  expect((await getJson(admin.api, `/api/swaps/${swapId}/members`)).total).toBe(0);

  const ok = await join({
    experience: { ...x, styles: ['other', 'bright'], styleOther: 'Cottagecore' },
    about: { ...a, pinterest: '@quilt_fan', sewingMachine: 'Bernina 350' },
    volunteer: { guardian: true, angel: false },
  });
  expect(ok.status()).toBe(200);
  const saved = await profile(user);
  // Styles keep the page's order; volunteering is per swap, so the profile doesn't have it.
  expect(saved.experience).toEqual({ ...x, styles: ['bright', 'other'], styleOther: 'Cottagecore' });
  expect(saved.about).toEqual({ ...a, pinterest: 'quilt_fan', pinterestUrl: 'https://www.pinterest.com/quilt_fan/', sewingMachine: 'Bernina 350' });
  const { member } = await getJson(admin.api, `/api/swaps/${swapId}/members/${user.userId}`);
  expect(member.volunteer).toEqual({ guardian: true, angel: false });
  expect(member.about.sewingMachine).toBe('Bernina 350');

  // Managers can list the volunteers.
  const ids = async (q: string) => (await getJson(admin.api, `/api/swaps/${swapId}/members?${q}`)).members.map((m: { userId: string }) => m.userId);
  expect(await ids('volunteer=guardian')).toEqual([user.userId]);
  expect(await ids('volunteer=angel')).toEqual([]);
  expect((await admin.api.get(`/api/swaps/${swapId}/members?volunteer=boss`)).status()).toBe(400);
  await user.api.dispose();
});
