import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { signIn } from '../helpers/auth';
import { uniqueEmail } from '../helpers/mailpit';
import { checkButton, fillAnswers, fillUsAddress, postLink, SIGNUP_EXTRAS, uniqueHandle, US_ADDRESS, yesNo } from '../helpers/signup';

const ADMIN_EMAIL = 'admin@example.test';

test.describe.configure({ mode: 'serial' });

let adminContext: BrowserContext;
let admin: Page;

test.beforeAll(async ({ browser }) => {
  adminContext = await browser.newContext();
  admin = await adminContext.newPage();
  await signIn(admin, ADMIN_EMAIL);
});

test.afterAll(async () => {
  await adminContext.close();
});

async function newSignedInUser(browser: Browser, prefix: string) {
  const email = uniqueEmail(prefix);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email);
  return { email, context, page };
}

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** An open swap, created by the admin (who manages every swap). */
async function openSwap(title: string) {
  const res = await admin.request.post('/api/swaps', {
    data: {
      title,
      description: 'Make something small.',
      signUpOpens: day(-1),
      signUpCloses: day(5),
      partnersAnnounced: day(7),
      makingDeadline: day(30),
      shipBy: day(35),
    },
  });
  return (await res.json()).swap.swapId as string;
}

const check = (page: Page, input: string) => page.request.post('/api/me/instagram/check', { data: { input } });
const join = (page: Page, swapId: string, data: object) =>
  page.request.put(`/api/swaps/${swapId}/membership`, { data: { ...SIGNUP_EXTRAS, ...data } });

test('signing up takes a link to one of your posts, with help for copying it', async ({ browser }) => {
  const user = await newSignedInUser(browser, 'signup');
  const title = `Sign-up ${Date.now()}`;
  const swapId = await openSwap(title);
  const { page } = user;

  await page.goto(`/swaps/${swapId}`);
  await page.getByRole('link', { name: 'Join this swap' }).click();
  await expect(page.getByRole('heading', { name: `Sign up for ${title}` })).toBeVisible();
  await expect(page.getByText(user.email, { exact: true })).toBeVisible();
  const joinButton = page.getByRole('button', { name: 'Join this swap' });
  await expect(joinButton).toBeDisabled();
  await fillUsAddress(page);

  // The help button opens step-by-step directions, and closes them again.
  const helpButton = page.getByRole('button', { name: 'How do I copy a post link?' });
  const help = page.getByRole('region', { name: 'How to copy a post link' });
  await expect(help).toBeHidden();
  await expect(helpButton).toHaveAttribute('aria-expanded', 'false');
  await helpButton.click();
  await expect(page.getByRole('button', { name: 'Hide help' })).toHaveAttribute('aria-expanded', 'true');
  await expect(help).toContainText('On a phone, in the Instagram app');
  await expect(help).toContainText('Copy link');
  await expect(help).toContainText('On a computer');
  await help.getByRole('button', { name: 'Close help' }).click();
  await expect(help).toBeHidden();

  // A name instead of a link: told what's needed, and the help opens by itself.
  const igInput = page.getByLabel('A link to one of your Instagram posts');
  await igInput.fill('@jane');
  await checkButton(page).click();
  await expect(page.getByRole('alert')).toContainText('We need a link to one of your posts');
  await expect(help).toBeVisible();
  await page.getByRole('button', { name: 'Hide help' }).click();

  // The link exactly as Instagram copies it: the page names the post's owner.
  const handle = uniqueHandle('jane');
  await igInput.fill(` ${postLink(handle)} `);
  await checkButton(page).click();
  await expect(page.getByText(`This post belongs to @${handle}, and the account is public.`)).toBeVisible();
  await expect(page.getByRole('link', { name: `@${handle}` })).toHaveAttribute('href', `https://www.instagram.com/${handle}/`);

  // The button waits before another check, and the API refuses rapid checks too.
  await expect(page.getByRole('button', { name: /Try again in \d+s/ })).toBeDisabled();
  const tooSoon = await check(page, postLink(handle));
  expect(tooSoon.status()).toBe(429);
  expect((await tooSoon.json()).retryAfterSeconds).toBeGreaterThan(0);

  // A link we can't open: guidance, the help again, and no joining.
  await igInput.fill(postLink(uniqueHandle('nosuch')));
  await expect(joinButton).toBeDisabled();
  await expect(checkButton(page)).toBeEnabled({ timeout: 15_000 });
  await checkButton(page).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText("We couldn't open that post.");
  await expect(alert).toContainText('Copy the link again');
  await expect(alert).toContainText('needs to be public');
  await expect(help).toBeVisible();
  await expect(joinButton).toBeDisabled();

  // A private account's post looks the same. The failed check also clears the earlier pass on the server.
  await igInput.fill(postLink(uniqueHandle('private')));
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toContainText("We couldn't open that post.");
  await expect(joinButton).toBeDisabled();
  const sneaky = await join(page, swapId, { address: US_ADDRESS });
  expect(sneaky.status()).toBe(400);
  expect((await sneaky.json()).error).toMatch(/Instagram/);

  // Fixed: it joins.
  await igInput.fill(postLink(handle));
  await expect(checkButton(page)).toBeEnabled({ timeout: 15_000 });
  await checkButton(page).click();
  await expect(page.getByText(`This post belongs to @${handle}, and the account is public.`)).toBeVisible();
  await joinButton.click();
  await expect(page.getByText("We've received your sign-up.")).toBeVisible();

  // The manager sees the confirmed Instagram on the members list.
  await admin.goto(`/manage/swaps/${swapId}/members`);
  const row = admin.getByRole('listitem', { name: user.email });
  await expect(row.getByRole('link', { name: `@${handle}` })).toBeVisible();
  await expect(row.getByText('Instagram unconfirmed')).toHaveCount(0);

  // Their details are saved, so the next swap's form is filled in and ready.
  const nextId = await openSwap(`Next ${Date.now()}`);
  await page.goto(`/swaps/${nextId}/join`);
  await expect(page.getByLabel('Street address')).toHaveValue(US_ADDRESS.line1);
  await expect(page.getByLabel('State')).toHaveValue(US_ADDRESS.region);
  await expect(page.getByLabel('Phone number')).toHaveValue('(201) 555-0123');
  await expect(page.getByLabel('Favorite sweet treats?')).toHaveValue(SIGNUP_EXTRAS.about.favoriteTreat);
  await expect(page.getByLabel(/participated in other online swaps/)).toHaveValue(SIGNUP_EXTRAS.experience.otherSwaps);
  await expect(page.getByRole('checkbox', { name: 'Modern' })).toBeChecked();
  await expect(yesNo(page, 'Are you willing to ship internationally?', 'Yes')).toBeChecked();
  // Volunteering is asked again for each swap.
  await expect(yesNo(page, /Swap Guardian/, 'No')).not.toBeChecked();
  await yesNo(page, /Swap Guardian/, 'Yes').check();
  await yesNo(page, /Swap Angel/, 'No').check();
  await expect(igInput).toHaveValue(`https://www.instagram.com/p/${handle}/`);
  await expect(page.getByText(`This post belongs to @${handle}, and the account is public.`)).toBeVisible();
  await page.getByRole('button', { name: 'Join this swap' }).click();
  await expect(page.getByText("We've received your sign-up.")).toBeVisible();

  await user.context.close();
});

test("when Instagram won't show the post, the person types their name, says it's public, and is flagged", async ({ browser }) => {
  const user = await newSignedInUser(browser, 'unconfirmed');
  const swapId = await openSwap(`Unconfirmed ${Date.now()}`);
  const { page } = user;
  const handle = uniqueHandle('unknown');

  await page.goto(`/swaps/${swapId}/join`);
  await fillUsAddress(page);
  await page.getByLabel('A link to one of your Instagram posts').fill(postLink(handle));
  await checkButton(page).click();
  await expect(page.getByText("Instagram isn't answering right now.")).toBeVisible();
  const joinButton = page.getByRole('button', { name: 'Join this swap' });
  await expect(joinButton).toBeDisabled();
  await expect(checkButton(page)).toBeDisabled();

  await page.getByLabel('Your Instagram name').fill(`@${handle}`);
  await expect(checkButton(page)).toBeEnabled({ timeout: 15_000 });
  await checkButton(page).click();
  await expect(page.getByText(`We couldn't confirm that @${handle} is public.`)).toBeVisible();
  await expect(page.getByLabel('Your Instagram name')).toHaveValue(handle);
  await expect(joinButton).toBeDisabled();

  // The API insists on the box too.
  expect((await join(page, swapId, { address: US_ADDRESS })).status()).toBe(400);

  await page.getByLabel("I've checked that my Instagram account is public").check();
  await joinButton.click();
  await expect(page.getByText("We've received your sign-up.")).toBeVisible();

  await admin.goto(`/manage/swaps/${swapId}/members`);
  const row = admin.getByRole('listitem', { name: user.email });
  await expect(row.getByRole('link', { name: `@${handle}` })).toBeVisible();
  await expect(row.getByText('Instagram unconfirmed')).toBeVisible();

  await user.context.close();
});

test('joining needs a valid address for the country and a checked Instagram', async ({ browser }) => {
  const user = await newSignedInUser(browser, 'address');
  const swapId = await openSwap(`Address ${Date.now()}`);
  const { page } = user;

  // Nothing checked yet.
  const unchecked = await join(page, swapId, { address: US_ADDRESS });
  expect(unchecked.status()).toBe(400);
  expect((await unchecked.json()).error).toMatch(/Instagram/);

  // Not an Instagram link at all: refused before anyone asks Instagram.
  const bad = await check(page, 'jane smith');
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error).toMatch(/doesn't look like a link to an Instagram post/);

  expect((await check(page, postLink(uniqueHandle()))).status()).toBe(200);
  const expectProblem = async (address: object, message: RegExp) => {
    const res = await join(page, swapId, { address });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toMatch(message);
  };
  await expectProblem({}, /first name/);
  await expectProblem({ ...US_ADDRESS, lastName: '' }, /last name/);
  await expectProblem({ ...US_ADDRESS, postalCode: '1234' }, /ZIP/);
  await expectProblem({ ...US_ADDRESS, region: 'ON' }, /state/);
  await expectProblem({ ...US_ADDRESS, country: 'CA', region: 'ON', postalCode: '12345' }, /postal code/);
  await expectProblem({ ...US_ADDRESS, country: 'GB', region: '', postalCode: '' }, /postal code/);

  // Canada: postal codes are tidied. Elsewhere, region and postal code are free text.
  expect((await join(page, swapId, { address: { ...US_ADDRESS, country: 'CA', region: 'ON', postalCode: 'k1a0b1' } })).status()).toBe(200);
  const saved = await (await page.request.get('/api/me/profile')).json();
  expect(saved.address).toMatchObject({ country: 'CA', region: 'ON', postalCode: 'K1A 0B1' });
  expect((await join(page, swapId, { address: { ...US_ADDRESS, country: 'GB', region: '', postalCode: 'SW1A 1AA' } })).status()).toBe(200);

  // The page shows the right fields for the saved country.
  await page.goto(`/swaps/${swapId}/join`);
  await expect(page.getByLabel('Country')).toHaveValue('GB');
  await expect(page.getByLabel('State, province, or region')).toBeVisible();
  await expect(page.getByLabel('Postal code')).toHaveValue('SW1A 1AA');
  await page.getByLabel('Country').selectOption('CA');
  await expect(page.getByLabel('Province or territory')).toBeVisible();

  await user.context.close();
});

test('the phone, favorite treat and shipping answer are asked for, and shown to the manager', async ({ browser }) => {
  const user = await newSignedInUser(browser, 'contact');
  const swapId = await openSwap(`Contact ${Date.now()}`);
  const { page } = user;

  await page.goto(`/swaps/${swapId}/join`);
  const callingCode = page.getByLabel('Calling code for your phone');
  // The calling code follows the address country until it's picked by hand.
  await expect(callingCode).toHaveValue('US');
  await page.getByLabel('Country').selectOption('CA');
  await expect(callingCode).toHaveValue('CA');
  await callingCode.selectOption('GB');
  await page.getByLabel('Country').selectOption('US');
  await expect(callingCode).toHaveValue('GB');

  await page.getByLabel('First name').fill('Uma');
  await page.getByLabel('Last name').fill('Contact');
  await page.getByLabel('Street address').fill(US_ADDRESS.line1);
  await page.getByLabel('City').fill(US_ADDRESS.city);
  await page.getByLabel('State').selectOption(US_ADDRESS.region);
  await page.getByLabel('ZIP code').fill(US_ADDRESS.postalCode);
  await page.getByLabel('Phone number').fill('07400 123456');
  await fillAnswers(page);
  await page.getByLabel('Favorite sweet treats?').fill('Lemon drizzle');
  await page.getByLabel('A link to one of your Instagram posts').fill(postLink(uniqueHandle('contact')));
  await checkButton(page).click();
  await expect(page.getByText(/and the account is public/)).toBeVisible();

  // Joining without answering about international shipping is stopped.
  const joinButton = page.getByRole('button', { name: 'Join this swap' });
  await joinButton.click();
  await expect(page.getByText("We've received your sign-up.")).toHaveCount(0);
  await yesNo(page, 'Are you willing to ship internationally?', 'No').check();
  await joinButton.click();
  await expect(page.getByText("We've received your sign-up.")).toBeVisible();

  await admin.goto(`/manage/swaps/${swapId}/members`);
  const row = admin.getByRole('listitem', { name: user.email });
  await expect(row.getByText("Won't ship abroad")).toBeVisible();
  await admin.getByLabel('Willing to ship internationally').selectOption('yes');
  await expect(admin.getByRole('listitem', { name: user.email })).toHaveCount(0);
  await admin.getByLabel('Willing to ship internationally').selectOption('no');
  await row.getByRole('link', { name: 'Uma Contact' }).click();
  await expect(admin.getByRole('link', { name: '+44 7400 123456' })).toHaveAttribute('href', 'tel:+447400123456');
  await expect(admin.getByText('Lemon drizzle')).toBeVisible();

  await user.context.close();
});

test('a wrong rules answer is highlighted until it is changed, and the swap post must be agreed to', async ({ browser }) => {
  const user = await newSignedInUser(browser, 'rules');
  const title = `Rules ${Date.now()}`;
  const res = await admin.request.post('/api/swaps', {
    data: {
      title,
      signUpOpens: day(-1),
      signUpCloses: day(5),
      partnersAnnounced: day(7),
      makingDeadline: day(30),
      shipBy: day(35),
      rulesPostUrl: 'https://www.example.com/blog/rules/',
      rulesQuestions: [
        { prompt: 'Can you mail your package early?', choices: ['Yes', 'No'], correct: ['No'] },
        { prompt: 'Who would you fight?', choices: ['100 duck-size horses', '1 horse-size duck'], correct: ['100 duck-size horses', '1 horse-size duck'] },
      ],
    },
  });
  const swapId = (await res.json()).swap.swapId as string;
  const { page } = user;
  await page.goto(`/swaps/${swapId}`);
  await expect(page.getByText('For more information, view the post here.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'view the post here' })).toHaveAttribute('href', 'https://www.example.com/blog/rules/');
  await page.goto(`/swaps/${swapId}/join`);
  await fillUsAddress(page);
  await page.getByLabel('A link to one of your Instagram posts').fill(postLink(uniqueHandle('rules')));
  await checkButton(page).click();
  await expect(page.getByText(/and the account is public/)).toBeVisible();

  const early = page.getByRole('group', { name: 'Can you mail your package early?' });
  await early.getByRole('radio', { name: 'Yes' }).check();
  await page.getByRole('group', { name: 'Who would you fight?' }).getByRole('radio', { name: '1 horse-size duck' }).check();
  await expect(page.getByRole('link', { name: 'swap post' }).first()).toHaveAttribute('href', 'https://www.example.com/blog/rules/');
  await page.getByRole('checkbox', { name: /agree to all the rules/ }).check();
  const joinButton = page.getByRole('button', { name: 'Join this swap' });
  await joinButton.click();
  await expect(early.getByText("That's not right.")).toBeVisible();
  await expect(page.getByText(/rules check answers isn't right/)).toBeVisible();
  // Only the wrong one is marked.
  await expect(page.getByRole('group', { name: 'Who would you fight?' }).getByText("That's not right.")).toHaveCount(0);

  await early.getByRole('radio', { name: 'No' }).check();
  await expect(early.getByText("That's not right.")).toHaveCount(0);
  await joinButton.click();
  await expect(page.getByText("We've received your sign-up.")).toBeVisible();

  // The manager sees the answers.
  await admin.goto(`/manage/swaps/${swapId}/members`);
  await admin.getByRole('listitem', { name: user.email }).getByRole('link').first().click();
  await expect(admin.getByRole('heading', { name: 'Rules check' })).toBeVisible();
  await expect(admin.getByText('1 horse-size duck')).toBeVisible();
  await user.context.close();
});
