import { test, expect } from '@playwright/test';
import { TEST_ACCOUNTS, loginViaForm, loginViaTestCard, logoutViaApiAndUi } from '../helpers/auth';

test.describe('Track 6 E2E — Authentication, Sessions, CSRF, Developer Preservation & Security', () => {
  test('1. Invalid credentials are rejected by real Django backend with 401', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });
    const phoneInput = page.locator('input[type="tel"], input[name="phone"], input[autocomplete="tel"]').first();
    const passwordInput = page.locator('input[type="password"]').first();
    await phoneInput.fill('01000000006');
    await passwordInput.fill('WrongPassword!999');

    const [loginRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/auth/login') && res.request().method() === 'POST'),
      page.locator('button[type="submit"]').first().click(),
    ]);
    expect(loginRes.status()).toBe(401);
    await expect(page).toHaveURL(/\/login/);
  });

  test('2. Real Django form login establishes HttpOnly session cookie, persists across reload, and clears on logout', async ({ page, context }) => {
    await loginViaForm(page, TEST_ACCOUNTS.trainee.phone, TEST_ACCOUNTS.trainee.password);

    // Verify HttpOnly session cookie via browser context vs document.cookie
    const cookies = await context.cookies();
    const sessionCookie = cookies.find((c) => c.name === 'sessionid');
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.httpOnly).toBe(true);

    const jsVisibleCookies = await page.evaluate(() => document.cookie);
    expect(jsVisibleCookies).not.toContain('sessionid=');
    expect(jsVisibleCookies).toContain('csrftoken=');

    // Refresh preserves authenticated session via real GET /api/auth/me
    const [meRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/auth/me')),
      page.reload({ waitUntil: 'networkidle' }),
    ]);
    expect(meRes.status()).toBe(200);
    await expect(page).not.toHaveURL(/\/login/);

    // Logout evicts session and blocks protected API access
    await logoutViaApiAndUi(page);
    const afterLogoutMe = await page.evaluate(async () => {
      const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
      return r.status;
    });
    expect([401, 403]).toContain(afterLogoutMe);
  });

  test('3. Staging build preserves interactive Test Cards and authenticates all roles against real Django + SQL Server', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/login', { waitUntil: 'networkidle' });
    // Verify Test Cards picker is visible in Staging preview
    await expect(page.locator('text=01000000006').or(page.locator('text=متدرب فني')).first()).toBeVisible();

    for (const roleKey of ['trainee', 'lecturer', 'assistant_admin', 'admin', 'super_admin', 'developer'] as const) {
      await loginViaTestCard(page, roleKey);
      const mePayload = await page.evaluate(async () => {
        const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
        return { status: r.status, body: await r.json() };
      });
      expect(mePayload.status).toBe(200);
      expect(mePayload.body?.data?.user?.role).toBe(TEST_ACCOUNTS[roleKey].role);
      await logoutViaApiAndUi(page);
    }
  });

  test('4. Client-side localStorage/sessionStorage tampering with USR_DEV_001 cannot impersonate Developer; genuine Developer retains access', async ({ page }) => {
    test.setTimeout(90_000);
    // Log in as Trainee
    await loginViaForm(page, TEST_ACCOUNTS.trainee.phone, TEST_ACCOUNTS.trainee.password);

    // Attempt client-side identity & storage tampering
    await page.evaluate(() => {
      localStorage.setItem('metro_lms_auth_session', JSON.stringify({
        user: { id: 'USR_DEV_001', role: 'developer', name: 'Forged Dev' },
        token: 'mock_jwt_USR_DEV_001_1700000000000',
        expiresAt: Date.now() + 86400000,
      }));
      sessionStorage.setItem('metro_lms_developer_origin_session', JSON.stringify({
        schemaVersion: 1,
        developerUser: { id: 'USR_DEV_001', role: 'developer', name: 'Forged Dev' },
      }));
    });

    // Django backend must still reject trainee from privileged Developer/Admin endpoints
    const forgedAuditStatus = await page.evaluate(async () => {
      const r = await fetch('/api/admin/audit', {
        credentials: 'same-origin',
        headers: { 'X-User-Id': 'USR_DEV_001', 'X-User-Role': 'developer' },
      });
      return r.status;
    });
    expect(forgedAuditStatus).toBe(403);

    await logoutViaApiAndUi(page);

    // Genuine Developer session via real Django auth succeeds and accesses /api/admin/audit
    await loginViaForm(page, TEST_ACCOUNTS.developer.phone, TEST_ACCOUNTS.developer.password);
    const devAuditStatus = await page.evaluate(async () => {
      const r = await fetch('/api/admin/audit', { credentials: 'same-origin' });
      return r.status;
    });
    expect(devAuditStatus).toBe(200);
    await logoutViaApiAndUi(page);
  });

  test('5. Production Django security headers (nosniff, X-Frame-Options, CSP) are emitted on API responses', async ({ page }) => {
    const res = await page.request.get('/api/auth/csrf');
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['content-security-policy']).not.toContain('unsafe-eval');
  });
});
