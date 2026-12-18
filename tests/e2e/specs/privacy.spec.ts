import { expect, request as pwRequest, test } from '@playwright/test';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Owner self-service for data: full export download, erase one person, schedule and cancel workspace deletion.
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const stamp = `${Date.now()}`;
const password = `E2e-pass-${stamp}!`;
const email = `privacy+${stamp}@e2e.socialbot.test`;
const company = `Privacy Dairy ${stamp}`;

test.describe.configure({ mode: 'serial', timeout: 90_000 });

test.beforeAll(async () => {
  const api = await pwRequest.newContext({ baseURL: API });
  await api.post('/v1/auth/register', {
    data: {
      name: 'Nila Owner',
      email,
      password,
      companyName: company,
      website: 'https://privacy.example',
      industry: 'FMCG',
      acceptTerms: true,
    },
  });
  const token = new URL(await linkFromMail(email, '/verify-email')).searchParams.get('token')!;
  expect((await api.post('/v1/auth/verify-email', { data: { token } })).ok()).toBe(true);
  const me = await (await api.get('/v1/me')).json();
  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  await db.query(`update tenants set status='active' where id=$1`, [me.activeTenant.id]);
  await db.end();
});

test('owner exports data, erases a person and schedules then cancels workspace deletion', async ({
  page,
}) => {
  await page.goto('/login?next=/app/settings');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(/\/app\/settings/);

  await page.getByRole('button', { name: 'Prepare export' }).click();
  const link = page.getByRole('link', { name: /^Download/ });
  await expect(link).toBeVisible({ timeout: 20_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toMatch(/^socialbot-export-.+\.zip$/);

  await page.getByRole('textbox', { name: /^Email/ }).fill('nobody@example.in');
  await page.getByLabel('Reason').fill('Customer asked by email');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Delete this person’s data' }).click();
  await expect(page.getByText('No leads matched. Nothing was deleted.')).toBeVisible();

  const del = page.getByRole('button', { name: 'Delete workspace in 7 days' });
  await expect(del).toBeDisabled();
  await page.getByLabel(`Type “${company}” to confirm`).fill(company);
  await del.click();
  await expect(page.getByText(/will be permanently deleted on/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel deletion' }).click();
  await expect(page.getByText('Deletion cancelled. Your workspace stays as it is.')).toBeVisible();
});
