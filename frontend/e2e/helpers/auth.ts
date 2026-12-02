import { expect, type Page } from '@playwright/test';

export const TEST_ACCOUNTS = {
  developer: { phone: '01000000001', password: 'MetroTest@2026', cardId: 'test-dev', role: 'developer' },
  super_admin: { phone: '01000000002', password: 'MetroTest@2026', cardId: 'test-super-admin', role: 'super_admin' },
  admin: { phone: '01000000003', password: 'MetroTest@2026', cardId: 'test-admin', role: 'admin' },
  assistant_admin: { phone: '01000000004', password: 'MetroTest@2026', cardId: 'test-assistant-admin', role: 'assistant_admin' },
  lecturer: { phone: '01000000005', password: 'MetroTest@2026', cardId: 'test-lecturer', role: 'lecturer' },
  trainee: { phone: '01000000006', password: 'MetroTest@2026', cardId: 'test-trainee', role: 'trainee' },
} as const;

export type TestAccountKey = keyof typeof TEST_ACCOUNTS;

export async function loginViaForm(page: Page, phone: string, password: string): Promise<void> {
  await page.goto('/login', { waitUntil: 'networkidle' });
  const phoneInput = page.locator('input[type="tel"], input[name="phone"], input[autocomplete="tel"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  await expect(phoneInput).toBeVisible();
  await phoneInput.fill(phone);
  await passwordInput.fill(password);

  const [loginRes] = await Promise.all([
    page.waitForResponse((res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST'),
    page.locator('button[type="submit"]').first().click(),
  ]);
  expect(loginRes.status()).toBe(200);
  await expect(page).not.toHaveURL(/\/login/);
}

export async function loginViaTestCard(page: Page, accountKey: TestAccountKey): Promise<void> {
  const account = TEST_ACCOUNTS[accountKey];
  await page.goto('/login', { waitUntil: 'networkidle' });
  const card = page.getByTestId(`demo-account-card-${account.cardId}`).or(
    page.locator(`button:has-text("${account.phone}")`).first()
  );
  // Developer card may be filtered out of picker in some views; fall back to real form login for developer if card isn't shown
  if ((await card.count()) > 0 && (await card.first().isVisible())) {
    const [loginRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST'),
      card.first().click(),
    ]);
    expect(loginRes.status()).toBe(200);
    await expect(page).not.toHaveURL(/\/login/);
  } else {
    await loginViaForm(page, account.phone, account.password);
  }
}

export async function logoutViaApiAndUi(page: Page): Promise<void> {
  const logoutBtn = page.locator('button[aria-label*="خروج"], button:has-text("تسجيل الخروج")').first();
  if ((await logoutBtn.count()) > 0 && (await logoutBtn.isVisible())) {
    const [logoutRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/auth/logout') && res.request().method() === 'POST'),
      logoutBtn.click(),
    ]);
    expect([200, 204]).toContain(logoutRes.status());
  } else {
    await page.evaluate(async () => {
      const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      const token = m ? decodeURIComponent(m[1]) : '';
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: token ? { 'X-CSRFToken': token } : {},
      });
    });
    await page.goto('/login', { waitUntil: 'networkidle' });
  }
  await expect(page).toHaveURL(/\/login/);
}
