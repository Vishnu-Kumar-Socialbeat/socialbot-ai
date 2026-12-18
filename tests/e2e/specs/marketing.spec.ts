import { expect, test } from '@playwright/test';

const pages = ['/', '/pricing', '/features/ai-chatbot', '/solutions/ecommerce', '/blog', '/login', '/signup'];

for (const width of [320, 768, 1440]) {
  test(`no horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const p of pages) {
      await page.goto(p);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${p} overflows by ${overflow}px`).toBeLessThanOrEqual(0);
    }
  });
}

test('home has one h1, meta description, canonical and JSON-LD in the initial HTML', async ({ request }) => {
  const html = await (await request.get('/')).text();
  expect(html.match(/<h1[\s>]/g)?.length).toBe(1);
  expect(html).toMatch(/<meta name="description" content="[^"]{50,}/);
  expect(html).toMatch(/<link rel="canonical"/);
  expect(html).toContain('application/ld+json');
});

test('pricing renders plans from the API', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.getByRole('heading', { name: 'Starter' })).toBeVisible();
  await expect(page.getByText('₹4,999').first()).toBeVisible();
});

test('keyboard: skip link is first focus and moves to main', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: /skip to/i });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main/);
});

test('dark mode toggle persists across navigation', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch to dark theme' }).first().click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.goto('/pricing');
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('interactive chat demo answers a question', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: /answer with sources/i }).click();
  const input = page.getByRole('textbox', { name: 'Your question' });
  await input.fill('Do you deliver on Sunday?');
  await input.press('Enter');
  await expect(
    page.getByRole('log', { name: 'Demo conversation' }).getByText('Do you deliver on Sunday?'),
  ).toBeVisible();
  // The demo assistant always replies (deterministic engine, labelled as a demo).
  await expect(page.getByRole('log', { name: 'Demo conversation' }).locator('.badge-ai')).toBeVisible({
    timeout: 5000,
  });
});

test('app routes are not indexable and redirect when signed out', async ({ request }) => {
  const r = await request.get('/app', { maxRedirects: 0 });
  expect(r.status()).toBeGreaterThanOrEqual(300);
  expect(r.headers()['location']).toContain('/login');
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/Disallow: \//);
});
