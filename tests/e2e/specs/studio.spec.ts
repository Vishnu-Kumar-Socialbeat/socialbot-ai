import { expect, test } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Full loop through the portal: style → publish → domain → install snippet → live on a separate site.
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const WIDGET = process.env.E2E_WIDGET_URL ?? 'http://localhost:4100';
const stamp = `${Date.now()}`;
let site: Server | undefined;
test.afterAll(() => site?.close());

test('owner styles, publishes and installs the widget, and it appears on their site', async ({ page }) => {
  const email = `studio+${stamp}@e2e.socialbot.test`;
  // Sign up through the web app's API rewrite so the session cookie lands in this browser context.
  const reg = await page.request.post('/api/auth/register', {
    data: {
      name: 'Studio Tester',
      email,
      password: `E2e-pass-${stamp}!`,
      companyName: `Studio Dairy ${stamp}`,
      website: 'https://studio-dairy.example',
      industry: 'FMCG',
      acceptTerms: true,
    },
  });
  expect(reg.status(), await reg.text()).toBe(202);
  const token = new URL(await linkFromMail(email, '/verify-email')).searchParams.get('token')!;
  expect((await page.request.post('/api/auth/verify-email', { data: { token } })).ok()).toBe(true);
  const meRes = await page.request.get('/api/me');
  expect(meRes.status(), await meRes.text()).toBe(200);
  const me = await meRes.json();
  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  await db.query(`update tenants set status='active' where id=$1`, [me.activeTenant.id]);
  await db.query(
    `insert into tenant_entitlements (tenant_id, key, limit_value, enabled) select $1, key, limit_value, enabled from plan_entitlements where plan_id='starter' on conflict (tenant_id, key) do update set limit_value=excluded.limit_value`,
    [me.activeTenant.id],
  );
  const bot = await (
    await page.request.post('/api/bots', {
      headers: { 'x-csrf-token': me.csrfToken },
      data: { name: 'Studio help' },
    })
  ).json();

  await page.goto('/app/widget');
  await expect(page.getByRole('heading', { name: 'Website widget' })).toBeVisible();
  await expect(page.getByText('Not published yet')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Appearance: low-contrast warning, then a valid brand colour and launcher text.
  await page.getByLabel('Text on brand colour', { exact: true }).fill('#2563ec');
  await expect(page.getByText(/Low contrast: Text on the brand colour/)).toBeVisible();
  await page.getByLabel('Text on brand colour', { exact: true }).fill('#ffffff');
  await page.getByLabel('Brand colour', { exact: true }).fill('#7c3aed');
  await page.getByLabel(/Launcher button text/).fill('Talk to Studio');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Version 1 is live.')).toBeVisible();
  await expect(page.getByText('Live: version 1')).toBeVisible();

  // Domains: add a host; the real DNS check fails with an explanation.
  await page.getByRole('tab', { name: 'Domains' }).click();
  await page.getByRole('textbox', { name: 'Domain' }).fill('127.0.0.1');
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByText('127.0.0.1', { exact: true })).toBeVisible();
  await page.getByText('DNS TXT record').click();
  await expect(page.getByText('_socialbot-challenge.127.0.0.1')).toBeVisible();
  await page.getByRole('button', { name: 'Check now' }).first().click();
  await expect(page.getByText(/could not find the TXT record/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Check failed')).toBeVisible();
  // A real DNS/HTTP proof needs a public domain; mark it verified for the rest of the flow.
  await db.query(`update domains set status='verified', verified_at=now() where bot_id=$1`, [bot.id]);
  await db.end();

  // Proactive messages: create a draft, check it with the test tool, then turn it on.
  await page.getByRole('tab', { name: 'Proactive messages' }).click();
  await expect(page.getByText('No proactive messages yet.')).toBeVisible();
  await page.getByRole('button', { name: 'New proactive message' }).click();
  await page.getByLabel('Name (only you see this)').fill('Pricing nudge');
  await page.getByLabel('Message shown to visitors').fill('Need help choosing a plan?');
  await page.getByLabel(/^Pages \(one per line/).fill('/pricing');
  await page.getByLabel('Delay (seconds)').fill('1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('“Need help choosing a plan?”')).toBeVisible();
  await expect(page.getByText('Draft', { exact: true })).toBeVisible();
  await page.getByLabel('Page path').fill('/pricing');
  await expect(page.getByRole('status').filter({ hasText: 'Pricing nudge' })).toContainText(
    'draft, not live yet',
  );
  await page.getByLabel('Page path').fill('/about');
  await expect(page.getByText('No message would show for this visit right now.')).toBeVisible();
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole('button', { name: 'New proactive message' }).click();
  await page.getByLabel('Only during business hours').check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: '/tmp/triggers-375.png', fullPage: true });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.setViewportSize({ width: 1280, height: 800 });

  // Install: snippet uses the configured widget origin and this assistant's public id.
  await page.getByRole('tab', { name: 'Install' }).click();
  await page.getByRole('button', { name: 'Next.js' }).click();
  await expect(page.locator('pre code')).toContainText(`data-bot="${bot.publicId}"`);
  await page.getByRole('button', { name: 'HTML / PHP' }).click();
  const snippet = (await page.locator('pre code').textContent())!;
  expect(snippet).toBe(`<script async src="${WIDGET}/loader.js" data-bot="${bot.publicId}"></script>`);

  // The customer's site with exactly that snippet shows the published design.
  site = createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><title>Studio Dairy</title><h1>Studio Dairy</h1>${snippet}`);
  });
  await new Promise<void>((r) => site!.listen(4201, '0.0.0.0', r));
  await page.goto('http://127.0.0.1:4201/');
  const launcher = page.getByRole('button', { name: 'Talk to Studio' });
  await expect(launcher).toBeVisible();
  await expect(launcher).toHaveCSS('background-color', 'rgb(124, 58, 237)');
  await page.goto('http://127.0.0.1:4201/pricing');
  await expect(page.getByRole('button', { name: /Need help choosing a plan\?/ })).toBeVisible({
    timeout: 5000,
  });
});
