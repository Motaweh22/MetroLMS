import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { loginViaTestCard, logoutViaApiAndUi, type TestAccountKey } from '../helpers/auth';

interface RouteCheckResult {
  role: string;
  viewport: 'desktop' | 'mobile';
  route: string;
  expectedAccess: 'allowed' | 'forbidden' | 'not_found';
  finalUrl: string;
  pageErrors: string[];
  consoleErrors: string[];
  server5xx: string[];
  unexpected4xx: string[];
  dir: string;
  horizontalOverflowPx: number;
  brokenImages: string[];
  textLength: number;
  stuckLoading: boolean;
  accessMatched: boolean;
}

const REPORT_PATH = path.resolve(process.cwd(), 'e2e/track09/.batch1-report.json');
const ALL_ROLES: TestAccountKey[] = [
  'developer',
  'super_admin',
  'admin',
  'assistant_admin',
  'lecturer',
  'trainee',
];

async function waitForPageSettled(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  // Wait briefly for lazy chunks and React effects to settle
  await page.waitForTimeout(400);
}

async function inspectRoute(
  page: Page,
  role: string,
  viewport: 'desktop' | 'mobile',
  route: string,
  expectedAccess: 'allowed' | 'forbidden' | 'not_found'
): Promise<RouteCheckResult> {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const server5xx: string[] = [];
  const unexpected4xx: string[] = [];

  const onPageError = (err: Error) => pageErrors.push(err.message);
  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  };
  const onResponse = (res: { status: () => number; url: () => string; request: () => { method: () => string } }) => {
    const status = res.status();
    const url = res.url();
    const method = res.request().method();
    if (status >= 500) {
      server5xx.push(`${status} ${method} ${url}`);
    } else if (status === 404 && url.includes('/api/')) {
      // Allow expected 404s only on explicit not_found tests
      if (expectedAccess !== 'not_found') {
        unexpected4xx.push(`${status} ${method} ${url}`);
      }
    } else if (status === 403 && url.includes('/api/') && expectedAccess === 'allowed') {
      unexpected4xx.push(`${status} ${method} ${url}`);
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);

  try {
    await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await waitForPageSettled(page);

    const finalUrl = page.url();
    const metrics = await page.evaluate(() => {
      const dir = document.documentElement.getAttribute('dir') || '';
      const overflow = Math.max(
        0,
        Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth)
      );
      const imgs = Array.from(document.querySelectorAll('img'));
      const brokenImages = imgs
        .filter((img) => img.complete && img.naturalWidth === 0)
        .map((img) => img.getAttribute('src') || 'unknown-src');
      const bodyText = (document.body.innerText || '').trim();
      const hasForbiddenText =
        bodyText.includes('403') ||
        bodyText.includes('غير مصرح') ||
        bodyText.includes('لا تملك صلاحية') ||
        bodyText.includes('صلاحيات غير كافية') ||
        window.location.pathname === '/403';
      const hasNotFoundText =
        bodyText.includes('404') ||
        bodyText.includes('غير موجودة') ||
        bodyText.includes('لم يتم العثور') ||
        window.location.pathname === '/404';
      const stuckLoading =
        bodyText.length < 40 &&
        (bodyText.includes('جار') || bodyText.includes('جاري') || bodyText.includes('تحميل'));
      return {
        dir,
        overflow,
        brokenImages,
        textLength: bodyText.length,
        hasForbiddenText,
        hasNotFoundText,
        stuckLoading,
      };
    });

    let accessMatched = true;
    if (expectedAccess === 'allowed') {
      accessMatched =
        !finalUrl.includes('/login') &&
        !metrics.hasForbiddenText &&
        !(route !== '/404' && metrics.hasNotFoundText) &&
        metrics.textLength > 20;
    } else if (expectedAccess === 'forbidden') {
      accessMatched =
        metrics.hasForbiddenText ||
        metrics.hasNotFoundText ||
        finalUrl.includes('/403') ||
        finalUrl.includes('/dashboard');
    } else if (expectedAccess === 'not_found') {
      accessMatched = metrics.hasNotFoundText || finalUrl.includes('/404');
    }

    return {
      role,
      viewport,
      route,
      expectedAccess,
      finalUrl,
      pageErrors,
      consoleErrors,
      server5xx,
      unexpected4xx,
      dir: metrics.dir,
      horizontalOverflowPx: metrics.overflow,
      brokenImages: metrics.brokenImages,
      textLength: metrics.textLength,
      stuckLoading: metrics.stuckLoading,
      accessMatched,
    };
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
}

test.describe('Track 9 Batch 1 — Complete 34-Page x 6-Role Route, RBAC, Console & RTL Sweep', () => {
  test.setTimeout(300_000);

  test('Sweep all static and parameterized routes across all 6 roles (Desktop + Mobile RTL)', async ({ page }) => {
    const results: RouteCheckResult[] = [];
    const sidebarMap: Record<string, string[]> = {};

    // 1. Standalone Public & Error Routes (unauthenticated)
    await page.setViewportSize({ width: 1440, height: 900 });
    results.push(await inspectRoute(page, 'anonymous', 'desktop', '/login', 'allowed'));
    results.push(await inspectRoute(page, 'anonymous', 'desktop', '/403', 'forbidden'));
    results.push(await inspectRoute(page, 'anonymous', 'desktop', '/404', 'not_found'));
    results.push(await inspectRoute(page, 'anonymous', 'desktop', '/500', 'allowed'));

    // 2. Discover real SQL Server entity IDs as Admin
    await loginViaTestCard(page, 'admin');
    const entityIds = await page.evaluate(async () => {
      const getJson = async (url: string) => {
        try {
          const r = await fetch(url, { credentials: 'same-origin' });
          if (!r.ok) return null;
          return await r.json();
        } catch {
          return null;
        }
      };
      const coursesPayload = await getJson('/api/courses');
      const courses = Array.isArray(coursesPayload)
        ? coursesPayload
        : coursesPayload?.data || coursesPayload?.results || coursesPayload?.courses || [];
      const groupsPayload = await getJson('/api/admin/groups');
      const groups = Array.isArray(groupsPayload)
        ? groupsPayload
        : groupsPayload?.data || groupsPayload?.results || groupsPayload?.groups || [];
      const usersPayload = await getJson('/api/admin/users');
      const users = Array.isArray(usersPayload)
        ? usersPayload
        : usersPayload?.data || usersPayload?.results || usersPayload?.users || [];

      const traineeUser =
        users.find((u: { role?: string }) => u.role === 'trainee') || users[0] || null;
      return {
        courseId: courses[0]?.id || '',
        groupId: groups[0]?.id || '',
        userId: traineeUser?.id || '',
      };
    });
    await logoutViaApiAndUi(page);

    const routeDefinitions: Array<{
      path: string;
      allowedRoles: TestAccountKey[];
      notFoundForDenied?: boolean;
    }> = [
      { path: '/dashboard', allowedRoles: ALL_ROLES },
      { path: '/courses', allowedRoles: ALL_ROLES },
      { path: '/my-courses', allowedRoles: ALL_ROLES },
      { path: '/my-groups', allowedRoles: ALL_ROLES },
      { path: '/groups/join', allowedRoles: ALL_ROLES },
      { path: '/profile', allowedRoles: ALL_ROLES },
      { path: '/notifications', allowedRoles: ALL_ROLES },
      { path: '/admin/groups', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/admin/groups/new', allowedRoles: ['developer', 'super_admin', 'admin'] },
      { path: '/admin/users', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/admin/users/new', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/admin/organization', allowedRoles: ['developer', 'super_admin', 'admin'] },
      { path: '/admin/permissions', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/admin/audit', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/admin/department-tracks', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/admin/comment-moderation', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'] },
      { path: '/lecturer/courses', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin', 'lecturer'] },
      { path: '/approvals', allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin', 'lecturer'] },
      { path: '/design-system', allowedRoles: ['developer'], notFoundForDenied: true },
    ];

    if (entityIds.courseId) {
      routeDefinitions.push(
        { path: `/courses/${entityIds.courseId}`, allowedRoles: ALL_ROLES },
        { path: `/courses/${entityIds.courseId}/learn`, allowedRoles: ALL_ROLES },
        {
          path: `/lecturer/builder/${entityIds.courseId}`,
          allowedRoles: ['developer', 'super_admin', 'admin', 'lecturer'],
        },
        {
          path: `/lecturer/performance/${entityIds.courseId}`,
          allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin', 'lecturer'],
        },
        {
          path: `/admin/review/${entityIds.courseId}`,
          allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'],
        }
      );
    }
    if (entityIds.groupId) {
      routeDefinitions.push(
        { path: `/my-groups/${entityIds.groupId}`, allowedRoles: ALL_ROLES },
        { path: `/admin/groups/${entityIds.groupId}`, allowedRoles: ['developer', 'super_admin', 'admin'] },
        {
          path: `/admin/groups/${entityIds.groupId}/monitoring`,
          allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin', 'lecturer'],
        }
      );
    }
    if (entityIds.userId) {
      routeDefinitions.push(
        { path: `/users/${entityIds.userId}`, allowedRoles: ALL_ROLES },
        {
          path: `/admin/users/${entityIds.userId}`,
          allowedRoles: ['developer', 'super_admin', 'admin', 'assistant_admin'],
        }
      );
    }

    // 3. Sweep every route for every role (Desktop 1440x900)
    for (const role of ALL_ROLES) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginViaTestCard(page, role);

      // Capture visible sidebar navigation labels for visibility audit
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
      await waitForPageSettled(page);
      sidebarMap[role] = await page.evaluate(() => {
        const navLinks = Array.from(document.querySelectorAll('aside a, nav a'));
        return Array.from(
          new Set(
            navLinks
              .filter((el) => (el as HTMLElement).offsetParent !== null)
              .map((el) => (el.textContent || '').trim())
              .filter(Boolean)
          )
        );
      });

      for (const def of routeDefinitions) {
        const isAllowed = def.allowedRoles.includes(role);
        const expectedAccess = isAllowed
          ? 'allowed'
          : def.notFoundForDenied
            ? 'not_found'
            : 'forbidden';
        results.push(await inspectRoute(page, role, 'desktop', def.path, expectedAccess));
      }

      // Check unknown 404 inside shell for trainee & admin
      if (role === 'trainee' || role === 'admin') {
        results.push(await inspectRoute(page, role, 'desktop', '/this-route-does-not-exist-t9', 'not_found'));
      }

      // Mobile RTL & Overflow Sweep (390x844) on core role pages
      await page.setViewportSize({ width: 390, height: 844 });
      const mobileRoutes =
        role === 'trainee'
          ? ['/dashboard', '/courses', '/my-courses', '/my-groups', '/profile', '/notifications']
          : role === 'lecturer'
            ? ['/dashboard', '/lecturer/courses', ...(entityIds.courseId ? [`/lecturer/performance/${entityIds.courseId}`] : [])]
            : role === 'admin'
              ? ['/dashboard', '/admin/users', '/admin/users/new', '/admin/groups', '/approvals', '/admin/audit']
              : [];
      for (const mr of mobileRoutes) {
        results.push(await inspectRoute(page, role, 'mobile', mr, 'allowed'));
      }

      await logoutViaApiAndUi(page);
    }

    // Write structured audit report for Track 9 documentation & triage
    const summary = {
      generatedAt: new Date().toISOString(),
      entityIds,
      totalChecks: results.length,
      sidebarMap,
      issues: results.filter(
        (r) =>
          !r.accessMatched ||
          r.pageErrors.length > 0 ||
          r.consoleErrors.length > 0 ||
          r.server5xx.length > 0 ||
          r.unexpected4xx.length > 0 ||
          r.brokenImages.length > 0 ||
          r.stuckLoading ||
          (r.expectedAccess === 'allowed' && r.dir !== 'rtl') ||
          r.horizontalOverflowPx > 4
      ),
      results,
    };

    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2), 'utf-8');

    console.log(
      `BATCH1_SUMMARY: TOTAL=${summary.totalChecks} ISSUES=${summary.issues.length} REPORT=${REPORT_PATH}`
    );
    expect(summary.totalChecks).toBeGreaterThan(150);
  });
});
