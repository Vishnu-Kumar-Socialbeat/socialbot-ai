import { expect, test } from '@playwright/test';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Needs the stack from README plus: API started with INGESTION_INLINE=true and AI pointed at
// fake-anthropic.mjs (test double), and E2E_OWNER_DB_URL for activating the throwaway workspace.
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const stamp = `${Date.now()}`;
const email = `kb+${stamp}@e2e.socialbot.test`;
const password = `E2e-pass-${stamp}!`;

test('assistant setup: FAQ + document → grounded answer with citation; upload rejection is explained', async ({
  page,
}) => {
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Kavya Iyer');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Company name').fill(`KB Dairy ${stamp}`);
  await page.getByLabel('Company website').fill('https://kb-dairy.example');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /create/i }).click();
  await page.goto((await linkFromMail(email, '/verify-email')).replace(/^https?:\/\/[^/]+/, ''));
  await page.waitForURL(/\/app/);

  // Simulate a paid plan for this throwaway workspace (billing is covered by its own tests).
  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  const { rows } = await db.query(
    `select m.tenant_id from memberships m join users u on u.id = m.user_id where u.email = $1`,
    [email],
  );
  await db.query(`update tenants set status='active' where id=$1`, [rows[0].tenant_id]);
  await db.query(
    `insert into tenant_entitlements (tenant_id, key, limit_value, enabled) select $1, key, limit_value, enabled from plan_entitlements where plan_id='starter' on conflict (tenant_id, key) do update set limit_value=excluded.limit_value`,
    [rows[0].tenant_id],
  );
  await db.end();

  await page.goto('/app/knowledge');
  await page.getByLabel('Assistant name').fill('Main website');
  await page.getByRole('button', { name: 'Create assistant' }).click();
  await expect(page.getByRole('tab', { name: 'Documents & websites' })).toBeVisible();

  // Upload a document and an unsupported file.
  const input = page.locator('input[type="file"]');
  await input.setInputFiles({
    name: 'stores.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Stores\n\nOur Adyar store is open from 7am to 10pm on all days.'),
  });
  await expect(page.locator('li p', { hasText: 'stores.md' }).first()).toBeVisible();
  await expect(page.getByText('Ready').first()).toBeVisible({ timeout: 15_000 });
  await input.setInputFiles({
    name: 'tool.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
  });
  await expect(page.getByText(/Unsupported file/)).toBeVisible();

  await page.getByRole('tab', { name: 'FAQs' }).click();
  await page.getByLabel('Question').fill('Do you deliver on Sundays?');
  await page.getByLabel('Answer').fill('Yes, milk is delivered on Sundays between 6am and 8am.');
  await page.getByRole('button', { name: 'Add FAQ' }).click();
  await expect(page.getByText('FAQ added.')).toBeVisible();

  await page.getByRole('tab', { name: 'Test answers' }).click();
  await page.getByLabel('Your question').fill('When is the Adyar store open?');
  await page.getByRole('button', { name: 'Ask' }).click();
  const log = page.getByRole('log', { name: 'Test conversation' });
  await expect(log).toContainText('Our Adyar store is open from 7am to 10pm on all days. [1]', {
    timeout: 15_000,
  });
  await expect(log).toContainText('[1] stores.md');
  await expect(page.getByRole('heading', { name: 'Passages used' })).toBeVisible();

  await page.getByLabel('Your question').fill('Do you sell bicycles or cycling accessories online?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(log).toContainText('did not find this in your knowledge');
});
