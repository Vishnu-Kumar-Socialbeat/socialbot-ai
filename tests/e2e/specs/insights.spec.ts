import {
  expect,
  request as pwRequest,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Live handoff end to end: a visitor on a customer site (:4203) asks for a person; two team members work
// the inbox in their own browsers. AI answers come from fake-anthropic.mjs (labelled test double).
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const WIDGET = process.env.E2E_WIDGET_URL ?? 'http://localhost:4100';
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const stamp = `${Date.now()}`;
const ownerEmail = `insights+${stamp}@e2e.socialbot.test`;
const agentEmail = `insights-agent+${stamp}@e2e.socialbot.test`;
const password = `E2e-pass-${stamp}!`;
const SITE = 'http://127.0.0.1:4203';

let api: APIRequestContext;
let site: Server;

test.describe.configure({ mode: 'serial', timeout: 90_000 });

test.beforeAll(async () => {
  api = await pwRequest.newContext({ baseURL: API });
  await api.post('/v1/auth/register', {
    data: {
      name: 'Priya Owner',
      email: ownerEmail,
      password,
      companyName: `Insights Dairy ${stamp}`,
      website: 'https://insights-dairy.example',
      industry: 'FMCG',
      acceptTerms: true,
    },
  });
  const link = await linkFromMail(ownerEmail, '/verify-email');
  const token = new URL(link).searchParams.get('token')!;
  expect((await api.post('/v1/auth/verify-email', { data: { token } })).ok()).toBe(true);
  const me = await (await api.get('/v1/me')).json();
  const csrf = { 'x-csrf-token': me.csrfToken as string };

  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  const tenantId = me.activeTenant.id as string;
  await db.query(`update tenants set status='active' where id=$1`, [tenantId]);
  await db.query(
    `insert into tenant_entitlements (tenant_id, key, limit_value, enabled) select $1, key, limit_value, enabled from plan_entitlements where plan_id='starter' on conflict (tenant_id, key) do update set limit_value=excluded.limit_value`,
    [tenantId],
  );

  const bot = await (await api.post('/v1/bots', { headers: csrf, data: { name: 'Insights help' } })).json();
  await api.post('/v1/knowledge/faqs', {
    headers: csrf,
    data: {
      botId: bot.id,
      question: 'What are your delivery hours?',
      answer: 'Milk is delivered between 6am and 9am every day.',
    },
  });
  await api.patch(`/v1/bots/${bot.id}/draft`, {
    headers: csrf,
    data: { appearance: { launcherLabel: 'Ask Insights' } },
  });
  const dom = await (
    await api.post('/v1/domains', { headers: csrf, data: { botId: bot.id, hostname: '127.0.0.1' } })
  ).json();
  await db.query(`update domains set status='verified', verified_at=now() where id=$1`, [dom.id]);
  await db.end();
  expect((await api.post(`/v1/bots/${bot.id}/publish`, { headers: csrf })).ok()).toBe(true);

  // A second team member with the agent role.
  expect(
    (await api.post('/v1/invitations', { headers: csrf, data: { email: agentEmail, role: 'agent' } })).ok(),
  ).toBe(true);
  const invite = await linkFromMail(agentEmail, '/accept-invite');
  const agentApi = await pwRequest.newContext({ baseURL: API });
  expect(
    (
      await agentApi.post('/v1/invitations/accept', {
        data: { token: new URL(invite).searchParams.get('token'), name: 'Arjun Agent', password },
      })
    ).ok(),
  ).toBe(true);
  await agentApi.dispose();

  site = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Insights Dairy</title></head>
<body><h1>Insights Dairy</h1><script async src="${WIDGET}/loader.js" data-bot="${bot.publicId}"></script></body></html>`);
  });
  await new Promise<void>((r) => site.listen(4203, '0.0.0.0', r));
});

test.afterAll(async () => {
  site?.close();
  await api?.dispose();
});

async function signIn(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(/\/app/);
  return page;
}

async function openChat(browser: Browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${SITE}/`);
  await page.getByRole('button', { name: 'Ask Insights' }).click();
  return { page, chat: page.frameLocator('iframe[title="Chat with Insights help"]') };
}

test('dealer directory: add, import, approve in the portal; visitor finds approved dealers only', async ({
  browser,
}) => {
  const owner = await signIn(browser, ownerEmail);
  await owner.getByRole('link', { name: 'Dealer directory' }).click();
  await expect(owner.getByText('0 of 0 dealers approved')).toBeVisible();

  // Validation, then a valid approved dealer.
  await owner.getByRole('button', { name: 'Add dealer' }).click();
  await expect(owner.getByText('Enter the dealer name')).toBeVisible();
  await owner.getByLabel('Name').fill('Sri Murugan Stores');
  await owner.getByLabel('Address').fill('12 Gandhi Road, T Nagar');
  await owner.getByLabel('City').fill('Chennai');
  await owner.getByLabel('PIN code').fill('600017');
  await owner.getByLabel('Products').fill('Milk, Curd');
  await owner.getByLabel('Approved: show to visitors').check();
  await owner.getByRole('button', { name: 'Add dealer' }).click();
  await expect(owner.getByText('Dealer added.')).toBeVisible();

  // CSV import: one new (not approved), one bad row reported by line.
  await owner
    .getByLabel('CSV file or text')
    .fill(
      'name,address,city,pin_code,products,approved\nAnand Dairy,4 Main Street,Chennai,600020,Milk,no\nBad Row,,Chennai,,,',
    );
  await owner.getByRole('button', { name: 'Import dealers' }).click();
  await expect(owner.getByText('Imported: 1 added, 0 updated, 1 rows skipped (see below).')).toBeVisible();
  await expect(owner.getByText(/Line 3: Enter the address/)).toBeVisible();
  await expect(owner.getByText('1 of 2 dealers approved')).toBeVisible();
  await expect(owner.getByRole('row', { name: /Anand Dairy/ })).toContainText('No (not approved)');

  // Visitor: city search shows only the approved dealer; location is never requested.
  const ctx = await browser.newContext();
  const visitor = await ctx.newPage();
  await visitor.goto(`${SITE}/`);
  await visitor.getByRole('button', { name: 'Ask Insights' }).click();
  const chat = visitor.frameLocator('iframe[title="Chat with Insights help"]');
  await chat.getByRole('button', { name: 'Find a dealer' }).click();
  const form = chat.getByRole('form', { name: 'Find a dealer' });
  await expect(form).toContainText('We don’t use your location.');
  await form.getByLabel('City or PIN code').fill('chennai');
  await form.getByLabel('Product').selectOption('Milk');
  await form.getByRole('button', { name: 'Search' }).click();
  await expect(form.getByRole('listitem')).toHaveCount(1);
  await expect(form).toContainText('Sri Murugan Stores');
  await expect(form).not.toContainText('Anand Dairy');
  await form.getByLabel('City or PIN code').fill('600020');
  await form.getByRole('button', { name: 'Search' }).click();
  await expect(form).toContainText('No dealers found for 600020.');

  // Approving the second dealer makes it visible.
  await owner.getByRole('button', { name: 'Approve Anand Dairy' }).click();
  await expect(owner.getByText('Anand Dairy is approved.')).toBeVisible();
  await form.getByRole('button', { name: 'Search' }).click();
  await expect(form).toContainText('Anand Dairy');
  await ctx.close();
  await owner.context().close();
});

test('analytics: counts the visitor chat and lead, filters by range, downloads CSV', async ({ browser }) => {
  const ctx = await browser.newContext();
  const visitor = await ctx.newPage();
  await visitor.goto(`${SITE}/`);
  await visitor.getByRole('button', { name: 'Ask Insights' }).click();
  const chat = visitor.frameLocator('iframe[title="Chat with Insights help"]');
  const box = chat.getByLabel('Type your message');
  await box.fill('What are your delivery hours?');
  await box.press('Enter');
  await expect(chat.getByRole('log', { name: 'Conversation' })).toContainText('Milk is delivered', {
    timeout: 15_000,
  });
  await chat.getByRole('button', { name: 'Talk to a person' }).click();
  const form = chat.getByRole('form', { name: 'Request a callback' });
  await form.getByLabel('Phone').fill('9876543210');
  await form.getByRole('button', { name: 'Request a callback' }).click();
  await expect(form).toHaveCount(0);
  await ctx.close();

  const owner = await signIn(browser, ownerEmail);
  await owner.getByRole('link', { name: 'Analytics' }).click();
  const leads = owner.getByRole('region', { name: 'Headline numbers' });
  await expect(leads).toContainText('Leads1');
  await expect(leads).toContainText('1 asked for a callback');
  await expect(leads).toContainText(/Conversion\s*\d+(\.\d)?%/);
  await expect(owner.getByRole('img', { name: /Leads per day, 1 in total/ })).toBeVisible();
  await owner.getByText('Show as table').click();
  await expect(owner.getByRole('table')).toBeVisible();

  // A range in the past has nothing.
  await owner.getByLabel('From', { exact: true }).fill('2026-01-01');
  await owner.getByLabel('To', { exact: true }).fill('2026-01-31');
  await expect(leads).toContainText('Leads0');

  await owner.getByRole('button', { name: '7 days' }).click();
  const download = owner.waitForEvent('download');
  await owner.getByRole('link', { name: 'Download daily CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^analytics-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  await owner.context().close();
});
