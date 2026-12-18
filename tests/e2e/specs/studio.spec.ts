import { expect, test } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { deflateSync } from 'node:zlib';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Full loop through the portal: style → publish → domain → install snippet → live on a separate site.
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const WIDGET = process.env.E2E_WIDGET_URL ?? 'http://localhost:4100';
const stamp = `${Date.now()}`;
let site: Server | undefined;

/** Minimal valid solid-colour RGB PNG (no external image tooling in the test package). */
function png(w: number, h: number, rgb: [number, number, number]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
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
  // Images: an SVG is refused; PNGs are re-encoded and shown in the preview.
  await page.getByLabel('Logo (chat header)').setInputFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });
  await expect(page.getByRole('alert').filter({ hasText: 'SVG is not supported' })).toBeVisible();
  await page.getByLabel('Logo (chat header)').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: png(300, 80, [20, 40, 160]),
  });
  await page.getByLabel('Avatar (chat button)').setInputFiles({
    name: 'avatar.png',
    mimeType: 'image/png',
    buffer: png(200, 200, [240, 160, 20]),
  });
  await expect(page.getByRole('img', { name: 'Current logo' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Current avatar' })).toBeVisible();
  if (process.env.E2E_SHOTS) {
    await page.screenshot({ path: '/tmp/appearance-1280.png', fullPage: true });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.screenshot({ path: '/tmp/appearance-375.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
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
  await expect
    .poll(() => launcher.locator('img.avatar').evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBe(256);
  await launcher.click();
  const logo = page.frameLocator('iframe[title="Chat with Studio help"]').locator('img.logo');
  await expect.poll(() => logo.evaluate((i: HTMLImageElement) => i.naturalHeight)).toBeGreaterThan(0);
  await page.goto('http://127.0.0.1:4201/');
  await page.goto('http://127.0.0.1:4201/pricing');
  await expect(page.getByRole('button', { name: /Need help choosing a plan\?/ })).toBeVisible({
    timeout: 5000,
  });
});
