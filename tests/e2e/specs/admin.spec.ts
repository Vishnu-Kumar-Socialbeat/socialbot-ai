import { expect, request as pwRequest, test, type APIRequestContext } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { Client } from 'pg';
import { linkFromMail } from './mailpit';

// Platform admin console: authenticator setup, workspace search, suspension, and client-granted support access.
const API = process.env.E2E_API_URL ?? 'http://localhost:4000';
const ownerDb =
  process.env.E2E_OWNER_DB_URL ?? 'postgres://socialbot_owner:socialbot_owner_dev@localhost:5432/socialbot';
const stamp = `${Date.now()}`;
const password = `E2e-pass-${stamp}!`;
const adminEmail = `admin+${stamp}@e2e.socialbot.test`;
const clientEmail = `client+${stamp}@e2e.socialbot.test`;
const company = `Console Dairy ${stamp}`;

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), the same algorithm authenticator apps use. */
function totp(secretB32: string, atMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secretB32.replace(/\s/g, '')) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function account(api: APIRequestContext, email: string, name: string, companyName: string) {
  await api.post('/v1/auth/register', {
    data: {
      name,
      email,
      password,
      companyName,
      website: 'https://console.example',
      industry: 'FMCG',
      acceptTerms: true,
    },
  });
  const token = new URL(await linkFromMail(email, '/verify-email')).searchParams.get('token')!;
  expect((await api.post('/v1/auth/verify-email', { data: { token } })).ok()).toBe(true);
  return (await api.get('/v1/me')).json();
}

let clientTenant: string;
test.describe.configure({ mode: 'serial', timeout: 90_000 });

test.beforeAll(async () => {
  const a = await pwRequest.newContext({ baseURL: API });
  const admin = await account(a, adminEmail, 'Asha Admin', `Ops ${stamp}`);
  const c = await pwRequest.newContext({ baseURL: API });
  const client = await account(c, clientEmail, 'Ravi Client', company);
  clientTenant = client.activeTenant.id;
  const db = new Client({ connectionString: ownerDb });
  await db.connect();
  await db.query(`update users set platform_role='platform_admin' where id=$1`, [admin.user.id]);
  await db.query(`update tenants set status='active' where id=$1`, [clientTenant]);
  await db.end();
});

test('admin sets up an authenticator, finds a workspace and suspends it; support access is client-controlled', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login?next=/admin');
  await page.getByLabel('Email').fill(adminEmail);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(/\/admin/);

  await expect(page.getByRole('heading', { name: 'Set up an authenticator app' })).toBeVisible();
  await page.getByRole('button', { name: 'Start setup' }).click();
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  const secret = (await page.locator('code').innerText()).replace(/\s/g, '');
  await page.getByLabel('6-digit code').fill(totp(secret));
  await page.getByRole('button', { name: 'Turn on and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();
  await expect(page.getByText('AI model cost (estimate)')).toBeVisible();

  await page.getByRole('link', { name: 'Workspaces', exact: true }).click();
  await page.getByLabel('Name or slug').fill(company);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: company }).click();
  await expect(page.getByRole('heading', { name: company })).toBeVisible();
  await page.getByLabel('Reason (kept in the audit log)').fill('Abuse report under review');
  await page.getByRole('button', { name: 'Suspend' }).click();
  await expect(page.getByText('Workspace suspended. Its widgets stop answering now.')).toBeVisible();
  await page.getByLabel('Reason (kept in the audit log)').fill('Review closed, no abuse found');
  await page.getByRole('button', { name: 'Reactivate' }).click();
  await expect(page.getByText('Workspace reactivated.')).toBeVisible();

  await page.getByRole('link', { name: 'Platform audit' }).click();
  await expect(page.getByRole('cell', { name: 'tenant.suspended' }).first()).toBeVisible();

  // A new browser session must enter a fresh code.
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto('/login?next=/admin');
  await p2.getByLabel('Email').fill(adminEmail);
  await p2.getByLabel('Password').fill(password);
  await p2.getByRole('button', { name: /sign in/i }).click();
  await expect(p2.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
  await p2.getByLabel('6-digit code').fill(totp(secret, Date.now() + 30_000));
  await p2.getByRole('button', { name: 'Continue' }).click();
  await expect(p2.getByRole('heading', { name: 'Platform overview' })).toBeVisible();

  // The client grants and withdraws support access from Settings.
  const cctx = await browser.newContext();
  const cp = await cctx.newPage();
  await cp.goto('/login?next=/app/settings');
  await cp.getByLabel('Email').fill(clientEmail);
  await cp.getByLabel('Password').fill(password);
  await cp.getByRole('button', { name: /sign in/i }).click();
  await cp.waitForURL(/\/app\/settings/);
  await expect(cp.getByRole('heading', { name: 'Support access' })).toBeVisible();
  await expect(cp.getByRole('button', { name: 'Grant access' })).toBeDisabled();
  await cp.getByLabel('What should support look at?').fill('Widget not showing on our site');
  await cp.getByLabel('For', { exact: true }).selectOption('2');
  await cp.getByRole('button', { name: 'Grant access' }).click();
  await expect(cp.getByText('Support can view this workspace for 2 hours.')).toBeVisible();
  await page.goto(`/admin/tenants/${clientTenant}`);
  await expect(page.getByText('Widget not showing on our site')).toBeVisible();
  await cp.getByRole('button', { name: 'Withdraw' }).click();
  await expect(cp.getByText('Support access withdrawn.')).toBeVisible();

  // A tenant user without a platform role gets a 404 for /admin.
  const res = await cp.goto('/admin');
  expect(res?.status()).toBe(404);
  await Promise.all([ctx.close(), ctx2.close(), cctx.close()]);
});
