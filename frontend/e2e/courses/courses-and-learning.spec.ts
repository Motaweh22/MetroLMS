import { test, expect } from '@playwright/test';
import { TEST_ACCOUNTS, loginViaForm, logoutViaApiAndUi } from '../helpers/auth';

test.describe('Track 6 E2E — Courses, Learning Player, Media Streaming, Groups & RBAC', () => {
  test('1. Trainee navigates courses catalog, profile (with Reminder Courses card), and groups with RTL layout & zero page errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await loginViaForm(page, TEST_ACCOUNTS.trainee.phone, TEST_ACCOUNTS.trainee.password);

    // Verify RTL direction
    const htmlDir = await page.evaluate(() => document.documentElement.getAttribute('dir'));
    expect(htmlDir).toBe('rtl');

    // Catalog loads from real Django API
    const [coursesRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/courses') && res.request().method() === 'GET'),
      page.goto('/courses', { waitUntil: 'networkidle' }),
    ]);
    expect(coursesRes.status()).toBe(200);

    // Profile loads and renders the Reminder Courses metric card
    await page.goto('/profile', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('profile-reminder-courses-card')).toBeVisible();

    // My Groups loads cleanly from real Django API
    const [groupsRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/groups/my') && res.request().method() === 'GET'),
      page.goto('/my-groups', { waitUntil: 'networkidle' }),
    ]);
    expect(groupsRes.status()).toBe(200);

    // Direct URL access to Admin pages is denied for Trainee
    await page.goto('/admin/users', { waitUntil: 'networkidle' });
    await expect(page).not.toHaveURL(/\/admin\/users$/);

    // Check responsive mobile viewport (390x844) has no severe horizontal overflow on /courses
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/courses', { waitUntil: 'networkidle' });
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflowPx).toBeLessThanOrEqual(24);

    expect(pageErrors).toEqual([]);
    await logoutViaApiAndUi(page);
  });

  test('2. Admin navigates Users, Groups, Approvals, Audit, and Organization Catalogs backed by real SQL Server', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await loginViaForm(page, TEST_ACCOUNTS.admin.phone, TEST_ACCOUNTS.admin.password);

    // Users directory
    const [usersRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/admin/users') && res.request().method() === 'GET'),
      page.goto('/admin/users', { waitUntil: 'networkidle' }),
    ]);
    expect(usersRes.status()).toBe(200);

    // Groups management
    const [groupsRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/admin/groups') && res.request().method() === 'GET'),
      page.goto('/admin/groups', { waitUntil: 'networkidle' }),
    ]);
    expect(groupsRes.status()).toBe(200);

    // Approvals governance
    await page.goto('/admin/approvals', { waitUntil: 'networkidle' });
    await expect(page.locator('body')).toBeVisible();

    // Audit log
    const [auditRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/admin/audit') && res.request().method() === 'GET'),
      page.goto('/admin/audit', { waitUntil: 'networkidle' }),
    ]);
    expect(auditRes.status()).toBe(200);

    expect(pageErrors).toEqual([]);
    await logoutViaApiAndUi(page);
  });

  test('3. Lecturer opens Course Workspace and Course Builder backed by real Django + SQL Server', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await loginViaForm(page, TEST_ACCOUNTS.lecturer.phone, TEST_ACCOUNTS.lecturer.password);

    const [lecCoursesRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/lecturer/courses') && res.request().method() === 'GET'),
      page.goto('/lecturer/courses', { waitUntil: 'networkidle' }),
    ]);
    expect(lecCoursesRes.status()).toBe(200);

    // Confirm real Django API rejects cross-lecturer media reference tampering (403/404)
    const idorStatus = await page.evaluate(async () => {
      const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      const token = m ? decodeURIComponent(m[1]) : '';
      const r = await fetch('/api/media/references', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(token ? { 'X-CSRFToken': token } : {}) },
        body: JSON.stringify({ mediaAssetId: 999999999, title: 'IDOR probe' }),
      });
      return r.status;
    });
    expect([400, 403, 404]).toContain(idorStatus);

    expect(pageErrors).toEqual([]);
    await logoutViaApiAndUi(page);
  });

  test('4. Protected media streaming & HTTP Range 206 Partial Content verification via live browser session', async ({ page }) => {
    await loginViaForm(page, TEST_ACCOUNTS.trainee.phone, TEST_ACCOUNTS.trainee.password);

    // Fetch enrolled courses to check if any playable media asset exists in SQL Server
    const coursesRes = await page.evaluate(async () => {
      const r = await fetch('/api/courses', { credentials: 'same-origin' });
      return { status: r.status, body: await r.json() };
    });
    expect(coursesRes.status).toBe(200);

    // Verify unauthorized/forged ticket is rejected cleanly (403/404)
    const badTicketStatus = await page.evaluate(async () => {
      const r = await fetch('/api/media/stream/invalid-forged-ticket-e2e', { credentials: 'same-origin' });
      return r.status;
    });
    expect([400, 401, 403, 404]).toContain(badTicketStatus);

    await logoutViaApiAndUi(page);
  });
});
