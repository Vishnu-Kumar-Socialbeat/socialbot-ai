import { expect, test } from '@playwright/test';
import { linkFromMail } from './mailpit';

const stamp = `${Date.now()}`;
const owner = `owner+${stamp}@e2e.socialbot.test`;
const password = `E2e-pass-${stamp}!`;

test.describe.configure({ mode: 'serial' });

test('signup → verify email → onboarding → billing → team → settings → sign out', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Asha Rao');
  await page.getByLabel('Work email').fill(owner);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Company name').fill(`E2E Foods ${stamp}`);
  await page.getByLabel('Company website').fill('https://e2e-foods.example');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /create/i }).click();
  await expect(page.getByText(/check your inbox/i)).toBeVisible();

  const verify = await linkFromMail(owner, '/verify-email');
  await page.goto(verify.replace(/^https?:\/\/[^/]+/, ''));
  await page.waitForURL(/\/app(\/billing)?$/);
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: /welcome, asha/i })).toBeVisible();
  await expect(page.getByText('1 of 3 done')).toBeVisible();

  await page.getByRole('link', { name: 'Billing & usage' }).click();
  await expect(page.getByRole('heading', { name: 'Billing & usage' })).toBeVisible();
  await expect(page.getByText(/online payments are not configured/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose Starter' })).toBeDisabled();
  await expect(page.getByText(/no invoices yet/i)).toBeVisible();

  await page.getByRole('link', { name: 'Team' }).click();
  await page.getByLabel('Work email').fill(`agent+${stamp}@e2e.socialbot.test`);
  await page.getByRole('button', { name: 'Send invite' }).click();
  // Workspace has no active plan, so seats are unprovisioned and the API must refuse (fail-closed).
  await expect(page.locator('div[role="alert"]:not(#__next-route-announcer__)')).toBeVisible();

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByLabel(/GSTIN/).fill('INVALID');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/valid 15-character GSTIN/)).toBeVisible();
  await page.getByLabel(/GSTIN/).fill('29ABCDE1234F1Z5');
  await page.getByLabel(/Address line 1/).fill('12 MG Road');
  await page.getByLabel(/City/).fill('Bengaluru');
  await page.getByLabel(/State/).fill('Karnataka');
  await page.getByLabel(/PIN code/).fill('560001');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Workspace settings saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/GSTIN/)).toHaveValue('29ABCDE1234F1Z5');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/login/);
  await page.goto('/app');
  await page.waitForURL(/\/login\?next=/);
});

test('sign in with wrong password shows an error, then succeeds', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(owner);
  await page.getByLabel('Password').fill('wrong-password-123');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.locator('div[role="alert"]:not(#__next-route-announcer__)')).toBeVisible();
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(/\/app$/);
});
