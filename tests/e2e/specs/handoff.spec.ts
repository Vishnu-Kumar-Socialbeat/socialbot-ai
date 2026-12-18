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

// Live handoff end to end: a visitor on a customer site (:4202) asks for a person; two team members work
// the inbox in their own browsers. AI answers come from fake-anthropic.mjs (labelled test double).
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const WIDGET = process.env.E2E_WIDGET_URL ?? 'http://localhost:4100';
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const stamp = `${Date.now()}`;
const ownerEmail = `handoff+${stamp}@e2e.socialbot.test`;
const agentEmail = `handoff-agent+${stamp}@e2e.socialbot.test`;
const password = `E2e-pass-${stamp}!`;
const SITE = 'http://127.0.0.1:4202';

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
      companyName: `Handoff Dairy ${stamp}`,
      website: 'https://handoff-dairy.example',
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

  const bot = await (await api.post('/v1/bots', { headers: csrf, data: { name: 'Handoff help' } })).json();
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
    data: { appearance: { launcherLabel: 'Ask Handoff' } },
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
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Handoff Dairy</title></head>
<body><h1>Handoff Dairy</h1><script async src="${WIDGET}/loader.js" data-bot="${bot.publicId}"></script></body></html>`);
  });
  await new Promise<void>((r) => site.listen(4202, '0.0.0.0', r));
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
  await page.getByRole('button', { name: 'Ask Handoff' }).click();
  return { page, chat: page.frameLocator('iframe[title="Chat with Handoff help"]') };
}

const csrfOf = async (p: Page) =>
  ((await (await p.request.get('/api/me')).json()) as { csrfToken: string }).csrfToken;

test('nobody online: "Talk to a person" offers a callback; the lead lands with consent and summaries', async ({
  browser,
}) => {
  const { page, chat } = await openChat(browser);
  const box = chat.getByLabel('Type your message');
  await box.fill('When do you deliver milk?');
  await box.press('Enter');
  const log = chat.getByRole('log', { name: 'Conversation' });
  await expect(log).toContainText('Milk is delivered between 6am and 9am', { timeout: 15_000 });

  await chat.getByRole('button', { name: 'Talk to a person' }).click();
  const form = chat.getByRole('form', { name: 'Request a callback' });
  await expect(form).toBeVisible();
  await expect(form).toContainText('Nobody from the team is available right now');
  // Marketing is never pre-ticked; follow-up consent is required for a callback.
  await expect(form.getByLabel('Send me offers and updates. I can opt out any time.')).not.toBeChecked();
  await form.getByLabel('You may contact me about this request.').uncheck();
  await form.getByRole('button', { name: 'Request a callback' }).click();
  await expect(form.getByRole('alert')).toContainText('Add a phone number or email');
  await form.getByLabel('Phone').fill('98765 43210');
  await form.getByRole('button', { name: 'Request a callback' }).click();
  await expect(form.getByRole('alert')).toContainText('Please allow us to contact you');
  await form.getByLabel('You may contact me about this request.').check();
  await form.getByLabel('Name (optional)').fill('Lakshmi');
  await form.getByRole('button', { name: 'Request a callback' }).click();
  await expect(form).toHaveCount(0);
  await expect(log).toContainText('Thanks! Your details were sent to the team.');
  await page.context().close();

  // The owner sees it in Leads, with transcript, consent record and AI summaries (test double).
  const owner = await signIn(browser, ownerEmail);
  await owner.getByRole('link', { name: 'Leads' }).click();
  await owner.getByRole('button', { name: 'Lakshmi' }).click();
  const drawer = owner.getByRole('dialog', { name: 'Lakshmi' });
  await expect(drawer).toContainText('+919876543210');
  await expect(drawer).toContainText('Asked for a callback (+40)');
  await expect(drawer.getByRole('region', { name: 'Transcript' })).toContainText('When do you deliver milk?');
  await expect(drawer).toContainText('Customer said: When do you deliver milk?', { timeout: 15_000 });
  await expect(drawer.getByRole('region', { name: 'Consent' })).toContainText('Follow-up about this request');

  // Edit the short summary (new version), then record a withdrawal of follow-up consent.
  await drawer.getByRole('button', { name: 'Edit' }).first().click();
  await drawer.getByLabel('Edit short summary').fill('Wants a callback about delivery timings.');
  await drawer.getByRole('button', { name: 'Save' }).click();
  await expect(drawer).toContainText('Summary saved as a new version.');
  await expect(drawer).toContainText('edited by Priya Owner');
  await drawer.getByRole('button', { name: 'Record withdrawal' }).click();
  await expect(drawer).toContainText('Withdrawal recorded.');
  await drawer.getByText(/^History \(\d+\)$/).click();
  await expect(drawer).toContainText('Follow-up withdrawn');

  // Status change shows in the table.
  await drawer.getByLabel('Status').selectOption('contacted');
  await expect(drawer).toContainText('Status updated.');
  await drawer.getByRole('button', { name: 'Close' }).click();
  await expect(owner.getByRole('row', { name: /Lakshmi/ })).toContainText('Contacted');

  // CSV export downloads through a single-use link.
  const download = owner.waitForEvent('download');
  await owner.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^leads-\d{4}-\d{2}-\d{2}\.csv$/);
  await owner.context().close();
});

test('live handoff: queue, take-over race, two-way realtime chat, AI stays silent, resolve', async ({
  browser,
}) => {
  const owner = await signIn(browser, ownerEmail);
  await owner.getByRole('link', { name: 'Live inbox' }).click();
  await expect(owner.getByText('You’re online')).toBeVisible();
  const agent = await signIn(browser, agentEmail);
  await agent.goto('/app/inbox');
  await expect(agent.getByText('You’re online')).toBeVisible();
  await expect(owner.getByText('2 of 2 online')).toBeVisible({ timeout: 10_000 });

  const { page: visitor, chat } = await openChat(browser);
  await chat.getByRole('button', { name: 'Talk to a person' }).click();
  await expect(chat.getByText('Waiting for a team member…')).toBeVisible();
  const log = chat.getByRole('log', { name: 'Conversation' });
  await expect(log).toContainText('We’ve asked a team member to join.');
  await expect(chat.getByRole('button', { name: 'Talk to a person' })).toBeHidden();

  // Both agents see it in the queue without reloading.
  for (const p of [owner, agent]) {
    await p.getByRole('tab', { name: /Queue/ }).click();
    await expect(p.getByRole('button', { name: /Handoff Dairy/ })).toBeVisible({ timeout: 10_000 });
  }

  // Race: both press take over at once; exactly one wins.
  const conv = await (await owner.request.get('/api/conversations?view=queue')).json();
  const id = conv.items[0].id as string;
  const [a, b] = await Promise.all([
    owner.request.post(`/api/conversations/${id}/takeover`, {
      headers: { 'x-csrf-token': await csrfOf(owner) },
    }),
    agent.request.post(`/api/conversations/${id}/takeover`, {
      headers: { 'x-csrf-token': await csrfOf(agent) },
    }),
  ]);
  expect([a.status(), b.status()].sort()).toEqual([200, 409]);
  const ownerWon = a.status() === 200;
  const winner = ownerWon ? owner : agent;
  const loser = ownerWon ? agent : owner;
  const winnerName = ownerWon ? 'Priya Owner' : 'Arjun Agent';

  await expect(chat.getByText('You’re chatting with the team')).toBeVisible({ timeout: 10_000 });
  await expect(log).toContainText('A team member has joined the chat.');

  await winner.getByRole('tab', { name: /My chats/ }).click();
  await winner.getByRole('button', { name: /Handoff Dairy/ }).click();
  const reply = winner.getByLabel('Reply to visitor');
  await expect(reply).toBeVisible();
  await reply.fill('Hello! How can I help with your order?');
  await reply.press('Enter');
  await expect(log).toContainText('Hello! How can I help with your order?', { timeout: 10_000 });

  // The other member sees who has it and cannot reply.
  await loser.goto('/app/inbox');
  if (!ownerWon) {
    await loser.getByRole('tab', { name: 'All' }).click();
    await loser.getByRole('button', { name: /Handoff Dairy/ }).click();
    await expect(loser.getByText(`${winnerName} is handling this chat.`)).toBeVisible();
  }
  await expect(loser.getByLabel('Reply to visitor')).toHaveCount(0);

  // Visitor typing shows to the agent; the visitor's message arrives live and the AI does not answer.
  const box = chat.getByLabel('Type your message');
  await box.pressSequentially('When', { delay: 50 });
  await expect(winner.getByText('Visitor is typing…')).toBeVisible({ timeout: 10_000 });
  await box.fill('When do you deliver milk?');
  await box.press('Enter');
  const messages = winner.getByRole('list', { name: 'Messages' });
  await expect(messages).toContainText('When do you deliver milk?', { timeout: 10_000 });
  await visitor.waitForTimeout(2000);
  await expect(log).not.toContainText('Milk is delivered between 6am and 9am');
  await expect(messages).not.toContainText('AI assistant ·');

  // Internal note and tag stay internal.
  await winner.getByLabel('Add internal note').fill('Regular customer, check subscription.');
  await winner.getByRole('button', { name: 'Save note' }).click();
  await expect(winner.getByText('Regular customer, check subscription.')).toBeVisible();
  await winner.getByLabel('Add tag').fill('Delivery');
  await winner.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(winner.getByRole('button', { name: 'Remove tag Delivery' })).toBeVisible();
  await expect(log).not.toContainText('Regular customer');

  await winner.getByRole('button', { name: 'Resolve' }).click();
  await expect(log).toContainText('This chat has been closed.', { timeout: 10_000 });
  await expect(chat.getByRole('button', { name: 'Talk to a person' })).toBeVisible();

  for (const p of [owner, agent, visitor]) await p.context().close();
});
