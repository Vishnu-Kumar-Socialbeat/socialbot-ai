import { expect, request as pwRequest, test, type APIRequestContext } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Real embed: the built loader (apps/widget, served on :4100) on a separate "customer" site (:4200),
// talking to the API (:4000) whose AI points at fake-anthropic.mjs (labelled test double).
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const WIDGET = process.env.E2E_WIDGET_URL ?? 'http://localhost:4100';
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const stamp = `${Date.now()}`;

let api: APIRequestContext;
let site: Server;
let publicId = '';

const page = (bot: string, body = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Meadow Dairy – Home</title></head>
<body><h1>Meadow Dairy</h1><button id="spa">Go to products</button>${body}
<script>document.getElementById('spa').onclick=()=>{history.pushState({}, '', '/products?email=x@y.z'); document.title='Products';}</script>
<script async src="${WIDGET}/loader.js" data-bot="${bot}"></script></body></html>`;

test.beforeAll(async () => {
  api = await pwRequest.newContext({ baseURL: API });
  const email = `widget+${stamp}@e2e.socialbot.test`;
  await api.post('/v1/auth/register', {
    data: {
      name: 'Widget Tester',
      email,
      password: `E2e-pass-${stamp}!`,
      companyName: `Widget Dairy ${stamp}`,
      website: 'https://widget-dairy.example',
      industry: 'FMCG',
      acceptTerms: true,
    },
  });
  const link = await linkFromMail(email, '/verify-email');
  const token = new URL(link).searchParams.get('token')!;
  expect((await api.post('/v1/auth/verify-email', { data: { token } })).ok()).toBe(true);
  const me = await (await api.get('/v1/me')).json();
  const csrf = { 'x-csrf-token': me.csrfToken as string };

  // Simulate a paid plan for this throwaway workspace (billing has its own tests).
  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  const tenantId = me.activeTenant.id as string;
  await db.query(`update tenants set status='active' where id=$1`, [tenantId]);
  await db.query(
    `insert into tenant_entitlements (tenant_id, key, limit_value, enabled) select $1, key, limit_value, enabled from plan_entitlements where plan_id='starter' on conflict (tenant_id, key) do update set limit_value=excluded.limit_value`,
    [tenantId],
  );

  const bot = await (await api.post('/v1/bots', { headers: csrf, data: { name: 'Meadow help' } })).json();
  publicId = bot.publicId;
  expect(
    (
      await api.post('/v1/knowledge/faqs', {
        headers: csrf,
        data: {
          botId: bot.id,
          question: 'What are your delivery hours?',
          answer: 'Milk is delivered between 6am and 9am every day.',
        },
      })
    ).ok(),
  ).toBe(true);
  await api.patch(`/v1/bots/${bot.id}/draft`, {
    headers: csrf,
    data: {
      appearance: {
        launcherLabel: 'Ask Meadow',
        welcome: 'Vanakkam! How can we help?',
        colors: { primary: '#0f766e' },
      },
    },
  });
  const dom = await (
    await api.post('/v1/domains', { headers: csrf, data: { botId: bot.id, hostname: '127.0.0.1' } })
  ).json();
  // DNS/file/meta checks need a public host; the probe is covered by unit/integration tests.
  await db.query(`update domains set status='verified', verified_at=now() where id=$1`, [dom.id]);
  await db.end();
  expect((await api.post(`/v1/bots/${bot.id}/publish`, { headers: csrf })).ok()).toBe(true);
  // A live proactive message on /offers after 1 second (rules are live on their own status, no publish).
  expect(
    (
      await api.post(`/v1/bots/${bot.id}/triggers`, {
        headers: csrf,
        data: {
          name: 'Offers nudge',
          message: 'Questions about this week’s offers?',
          status: 'published',
          conditions: {
            pages: [{ match: 'prefix', path: '/offers' }],
            delaySeconds: 1,
            scrollPercent: 0,
            minPagesViewed: 1,
            businessHours: null,
          },
        },
      })
    ).ok(),
  ).toBe(true);

  site = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(req.url?.startsWith('/bad') ? 'bot_doesnotexist000' : publicId));
  });
  await new Promise<void>((r) => site.listen(4200, '0.0.0.0', r));
});

test.afterAll(async () => {
  site?.close();
  await api?.dispose();
});

test('visitor chats on a verified site: grounded answer, keyboard, SPA context, reload restores', async ({
  page,
}) => {
  await page.goto('http://127.0.0.1:4200/');
  const launcher = page.getByRole('button', { name: 'Ask Meadow' });
  await expect(launcher).toBeVisible();
  await launcher.focus();
  await page.keyboard.press('Enter');
  const chat = page.frameLocator('iframe[title="Chat with Meadow help"]');
  await expect(chat.getByRole('heading', { name: 'Meadow help' })).toBeVisible();
  await expect(chat.getByText('Vanakkam! How can we help?')).toBeVisible();
  await expect(chat.getByText(/AI assistant/)).toBeVisible();

  const box = chat.getByLabel('Type your message');
  await expect(box).toBeFocused();
  await box.fill('When do you deliver milk?');
  await page.keyboard.press('Enter');
  const log = chat.getByRole('log', { name: 'Conversation' });
  await expect(log).toContainText('Milk is delivered between 6am and 9am every day. [1]', {
    timeout: 15_000,
  });
  await expect(log).toContainText('[1] What are your delivery hours?');

  // SPA navigation is reported with personal query values removed.
  await page.keyboard.press('Escape');
  await expect(launcher).toBeFocused();
  await page.getByRole('button', { name: 'Go to products' }).click();
  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  await expect
    .poll(
      async () =>
        (
          await db.query(
            `select page_url from visitor_sessions v join bots b on b.id=v.bot_id where b.public_id=$1 order by last_seen_at desc limit 1`,
            [publicId],
          )
        ).rows[0]?.page_url,
    )
    .toBe('http://127.0.0.1:4200/products');
  await db.end();

  // Reload in the same tab: the conversation is restored from the server.
  await page.reload();
  await page.getByRole('button', { name: 'Ask Meadow' }).click();
  await expect(chat.getByRole('log', { name: 'Conversation' })).toContainText(
    'Milk is delivered between 6am and 9am',
    {
      timeout: 10_000,
    },
  );
});

test('mobile: the chat fills the screen and closes back to the launcher', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:4200/');
  await p.getByRole('button', { name: 'Ask Meadow' }).tap();
  const frame = p.locator('iframe[title="Chat with Meadow help"]');
  await expect(frame).toBeVisible();
  // Poll: the opening animation (when motion is allowed) briefly offsets the panel.
  await expect
    .poll(async () => {
      const b = await frame.boundingBox();
      return b && [b.x, b.y, b.width, b.height].map(Math.round);
    })
    .toEqual([0, 0, 375, 740]);
  await p
    .frameLocator('iframe[title="Chat with Meadow help"]')
    .getByRole('button', { name: 'Close chat' })
    .tap();
  await expect(p.getByRole('button', { name: 'Ask Meadow' })).toBeVisible();
  await ctx.close();
});

test('the widget stays hidden on sites that are not verified or with an unknown assistant', async ({
  page,
}) => {
  await page.goto('http://localhost:4200/'); // "localhost" is not a verified host for this bot
  await page.waitForTimeout(1500);
  await expect(page.getByRole('button', { name: 'Ask Meadow' })).toHaveCount(0);
  await page.goto('http://127.0.0.1:4200/bad');
  await page.waitForTimeout(1500);
  await expect(page.locator('[data-socialbot]')).toHaveCount(0);
});

test('proactive message: shows on matching page only, dismiss respects cooldown, click opens chat', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  const prompt = p.getByRole('button', { name: /Questions about this week’s offers\?/ });
  await p.goto('http://127.0.0.1:4200/');
  await p.waitForTimeout(2500);
  await expect(prompt).toHaveCount(0); // home page does not match

  await p.goto('http://127.0.0.1:4200/offers/diwali');
  await expect(prompt).toBeVisible({ timeout: 5000 });
  await p.getByRole('button', { name: 'Dismiss message' }).click();
  await expect(prompt).toHaveCount(0);
  await p.reload();
  await p.waitForTimeout(2500);
  await expect(prompt).toHaveCount(0); // cooldown holds in this tab
  await ctx.close();

  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto('http://127.0.0.1:4200/offers');
  const prompt2 = p2.getByRole('button', { name: /Questions about this week’s offers\?/ });
  await expect(prompt2).toBeVisible({ timeout: 5000 });
  await prompt2.click();
  await expect(
    p2.frameLocator('iframe[title="Chat with Meadow help"]').getByRole('heading', { name: 'Meadow help' }),
  ).toBeVisible();
  await expect(prompt2).toHaveCount(0);
  await ctx2.close();
});
