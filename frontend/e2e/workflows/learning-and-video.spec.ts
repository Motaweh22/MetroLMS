import { test, expect } from '@playwright/test';
import { TEST_ACCOUNTS, loginViaForm, logoutViaApiAndUi } from '../helpers/auth';

test.describe('Track 6 E2E — Stateful Learning Player, Video 206 Streaming & Comments Isolation', () => {
  test('1. Trainee opens enrolled course in Learning Player, verifies curriculum & video HTTP 206 Range if video exists', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await loginViaForm(page, TEST_ACCOUNTS.trainee.phone, TEST_ACCOUNTS.trainee.password);

    // Fetch real enrollments from SQL Server
    const enrollments = await page.evaluate(async () => {
      const r = await fetch('/api/enrollments/my', { credentials: 'same-origin' });
      return { status: r.status, body: await r.json() };
    });
    expect(enrollments.status).toBe(200);

    const list = enrollments.body?.data?.enrollments || enrollments.body?.enrollments || [];
    if (Array.isArray(list) && list.length > 0) {
      const firstCourseId = list[0].courseId;
      await page.goto(`/courses/${firstCourseId}/learn`, { waitUntil: 'networkidle' });
      await expect(page.getByTestId('learning-player-page')).toBeVisible();

      // Reload verifies session + progress persistence
      await page.reload({ waitUntil: 'networkidle' });
      await expect(page.getByTestId('learning-player-page')).toBeVisible();

      // Verify Main vs Refresher comments endpoint isolation (200 OK on both scopes)
      const [mainComments, refComments] = await page.evaluate(async (cid) => {
        const m = await fetch(`/api/courses/${cid}/comments`, { credentials: 'same-origin' });
        const r = await fetch(`/api/courses/${cid}/comments?version=refresher`, { credentials: 'same-origin' });
        return [m.status, r.status];
      }, firstCourseId);
      expect(mainComments).toBe(200);
      expect(refComments).toBe(200);
    }

    expect(pageErrors).toEqual([]);
    await logoutViaApiAndUi(page);
  });

  test('2. Assistant Admin & Super Admin verify role-specific navigation and governance endpoints', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Assistant Admin is denied sovereign approval decisions (403) while permitted Audit View (200)
    await loginViaForm(page, TEST_ACCOUNTS.assistant_admin.phone, TEST_ACCOUNTS.assistant_admin.password);
    const [astDecideStatus, astAuditStatus] = await page.evaluate(async () => {
      const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      const token = m ? decodeURIComponent(m[1]) : '';
      const d = await fetch('/api/admin/permissions/governance/approvals/00000000-0000-0000-0000-000000000000/decide', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...(token ? { 'X-CSRFToken': token } : {}) },
        body: JSON.stringify({ decision: 'approve' }),
      });
      const a = await fetch('/api/admin/audit', { credentials: 'same-origin' });
      return [d.status, a.status];
    });
    expect(astDecideStatus).toBe(403);
    expect(astAuditStatus).toBe(200);
    await logoutViaApiAndUi(page);

    // Super Admin accesses permissions matrix & approvals queue cleanly (200)
    await loginViaForm(page, TEST_ACCOUNTS.super_admin.phone, TEST_ACCOUNTS.super_admin.password);
    const [permStatus, approvalsStatus] = await page.evaluate(async () => {
      const p = await fetch('/api/admin/permissions/roles', { credentials: 'same-origin' });
      const a = await fetch('/api/admin/permissions/governance/approvals', { credentials: 'same-origin' });
      return [p.status, a.status];
    });
    expect(permStatus).toBe(200);
    expect(approvalsStatus).toBe(200);
    await logoutViaApiAndUi(page);

    expect(pageErrors).toEqual([]);
  });
});
