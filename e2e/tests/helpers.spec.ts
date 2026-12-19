import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { openSignInLink, signIn } from '../helpers/auth';
import { listEmailIds, uniqueEmail, waitForEmail, waitForLoginEmail } from '../helpers/mailpit';
import { nameFields, postLink, uniqueHandle, US_ADDRESS, SIGNUP_EXTRAS } from '../helpers/signup';

// The helper pages: a manager adds a helper by email, the helper accepts from the email (signing
// in on the way), finds "Manage my pods", sees their pod read-only and sends a reminder.

const ADMIN_EMAIL = 'admin@example.test';
const run = Date.now().toString(36);
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test.describe.configure({ mode: 'serial' });

let adminContext: BrowserContext;
let admin: Page;
let swapId: string;
let podId: string;
const title = `Helper pages ${run}`;

test.beforeAll(async ({ browser }) => {
  adminContext = await browser.newContext();
  admin = await adminContext.newPage();
  await signIn(admin, ADMIN_EMAIL);
  const swap = await admin.request.post('/api/swaps', {
    data: {
      title,
      signUpOpens: day(-1),
      signUpCloses: day(5),
      partnersAnnounced: day(7),
      makingDeadline: day(30),
      shipBy: day(35),
    },
  });
  swapId = (await swap.json()).swap.swapId;
  podId = (await (await admin.request.post(`/api/swaps/${swapId}/pods`, { data: { name: 'Helped pod' } })).json()).pod.podId;

  // Two makers in the pod, making for each other, published.
  const ids: string[] = [];
  for (const name of ['Hana', 'Ike']) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, uniqueEmail(name.toLowerCase()));
    await page.request.post('/api/me/instagram/check', { data: { input: postLink(uniqueHandle(name.toLowerCase())) } });
    await page.request.put(`/api/swaps/${swapId}/membership`, { data: { address: { ...US_ADDRESS, ...nameFields(`${name} ${run}`) }, ...SIGNUP_EXTRAS } });
    ids.push((await (await page.request.get('/api/auth/me')).json()).user.userId);
    await context.close();
  }
  await admin.request.put(`/api/swaps/${swapId}/pods/${podId}/members`, { data: { userIds: ids } });
  await admin.request.put(`/api/swaps/${swapId}/assignments/${ids[0]}/${ids[1]}`, { data: {} });
  await admin.request.put(`/api/swaps/${swapId}/assignments/${ids[1]}/${ids[0]}`, { data: {} });
  await admin.request.post(`/api/swaps/${swapId}/publish`, { data: { confirm: true } });
});

test.afterAll(async () => {
  await adminContext.close();
});

test('a manager adds a helper, who accepts and looks after their pod', async ({ browser }) => {
  const email = uniqueEmail('podhelper');
  const before = await listEmailIds(email);

  await admin.goto(`/swaps/${swapId}`);
  await admin.getByRole('link', { name: 'Helpers' }).click();
  await admin.getByRole('button', { name: 'Add helper' }).click();
  await admin.getByLabel(/Type a name from this swap/).fill(email);
  await expect(admin.getByText(`We'll email an invitation to ${email}`)).toBeVisible();
  await admin.getByLabel('Helped pod').check();
  await admin.getByRole('button', { name: 'Send invitation' }).click();
  await expect(admin.getByText(`Sent an invitation to ${email}`)).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Invitations' }).getByText(email)).toBeVisible();

  // The helper opens the link signed out, signs in, and comes back to the invitation.
  const mail = await waitForEmail(email, /would you help with a pod/, { excludeIds: before });
  const path = /\/helper-invite\/[\w-]+/.exec(mail.text)![0];
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  const loginBefore = await listEmailIds(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await openSignInLink(page, (await waitForLoginEmail(email, { excludeIds: loginBefore })).token);
  await expect(page.getByText(/has asked you to help with/)).toBeVisible();
  await page.getByRole('button', { name: "Yes, I'll help" }).click();
  await expect(page.getByText(`You're a helper for ${title}.`)).toBeVisible();

  // Home shows "Manage my pods"; with one swap it goes straight to its pods.
  await page.goto('/');
  await page.getByRole('link', { name: 'Manage my pods' }).click();
  await expect(page.getByRole('heading', { name: 'Your pods' })).toBeVisible();
  await page.getByRole('link', { name: 'Helped pod' }).click();

  // Read-only: people and pairings, but no skill, pairing or pod controls.
  await expect(page.getByRole('heading', { name: 'Helped pod' })).toBeVisible();
  await expect(page.getByRole('link', { name: `Hana ${run}` }).first()).toBeVisible();
  await expect(page.getByLabel(/Skill level for/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Auto-assign makers' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Move to Default' })).toHaveCount(0);
  await expect(page.getByText('Find a person to add to this pod')).toHaveCount(0);

  await page.getByRole('link', { name: `Hana ${run}` }).first().click();
  await expect(page.getByRole('heading', { name: 'Mailing address' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Stop making for/ })).toHaveCount(0);
  await expect(page.getByText(/Find someone for .* to make for/)).toHaveCount(0);

  // Reminders.
  await page.goto(`/manage/swaps/${swapId}/members?needs=confirmation`);
  await expect(page.getByRole('heading', { name: 'People in your pods' })).toBeVisible();
  await page.getByRole('button', { name: 'Select all shown' }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: /Send reminder to 2 people/ }).click();
  await expect(page.getByText('Sending 2 reminders.')).toBeVisible();

  // The manager sees the helper and can remove them.
  await admin.reload();
  const row = admin.getByRole('region', { name: 'Helpers' }).getByRole('listitem', { name: email });
  await expect(row.getByText('Pods: Helped pod')).toBeVisible();
  admin.once('dialog', (d) => d.accept());
  await row.getByRole('button', { name: 'Remove helper' }).click();
  await expect(admin.getByText(/is no longer a helper/)).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /^Hello, / })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage my pods' })).toHaveCount(0);
  await context.close();
});

test('a manager adds a super helper, who can run the swap but not delete it', async ({ browser }) => {
  const email = uniqueEmail('superhelper');
  const before = await listEmailIds(email);

  await admin.goto(`/manage/swaps/${swapId}/helpers`);
  await admin.getByRole('button', { name: 'Add helper' }).click();
  await admin.getByLabel(/Type a name from this swap/).fill(email);
  await admin.getByLabel(/Super helper: help run the whole swap/).check();
  await expect(admin.getByLabel('Helped pod')).toHaveCount(0);
  await admin.getByRole('button', { name: 'Send invitation' }).click();
  await expect(admin.getByText(`Sent an invitation to ${email}. They'll become a super helper`)).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Invitations' }).getByRole('listitem', { name: email }).getByText('Super helper')).toBeVisible();

  const mail = await waitForEmail(email, /would you help run this swap/, { excludeIds: before });
  const path = /\/helper-invite\/[\w-]+/.exec(mail.text)![0];
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email);
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'Be a super helper' })).toBeVisible();
  await page.getByRole('button', { name: "Yes, I'll help" }).click();
  await expect(page.getByText(`You're a super helper for ${title}.`)).toBeVisible();

  // The swap page has the manager's buttons, and editing works, but there's no delete.
  await page.getByRole('link', { name: 'Go to the swap' }).click();
  await expect(page.getByRole('link', { name: 'Manage my pods' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit this swap' }).click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete swap…' })).toHaveCount(0);

  // The manager sees the badge and can make them a regular helper with a pod.
  await admin.reload();
  const row = admin.getByRole('region', { name: 'Helpers' }).getByRole('listitem', { name: email });
  await expect(row.getByText('Super helper')).toBeVisible();
  await row.getByRole('button', { name: 'Make regular helper' }).click();
  await row.getByLabel('Helped pod').check();
  await row.getByRole('button', { name: 'Make regular helper' }).click();
  await expect(admin.getByText(/is now a regular helper/)).toBeVisible();
  await expect(row.getByText('Pods: Helped pod')).toBeVisible();
  await context.close();
});
