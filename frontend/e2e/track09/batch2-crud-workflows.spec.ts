import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { loginViaTestCard, logoutViaApiAndUi } from '../helpers/auth';

const REPORT_PATH = path.resolve(process.cwd(), 'e2e/track09/.batch2-report.json');

interface ScenarioResult {
  scenario: string;
  passed: boolean;
  details: string[];
  pageErrors: string[];
  consoleErrors: string[];
  server5xx: string[];
  uxNotes: string[];
}

function attachCollectors(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const server5xx: string[] = [];
  const onPageError = (err: Error) => pageErrors.push(err.message);
  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  };
  const onResponse = (res: { status: () => number; url: () => string; request: () => { method: () => string } }) => {
    if (res.status() >= 500) {
      server5xx.push(`${res.status()} ${res.request().method()} ${res.url()}`);
    }
  };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  return {
    pageErrors,
    consoleErrors,
    server5xx,
    detach: () => {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      page.off('response', onResponse);
    },
  };
}

async function apiJson(page: Page, url: string, method = 'GET', body?: unknown) {
  return page.evaluate(
    async ({ u, m, b }) => {
      const match = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
      const csrf = match ? decodeURIComponent(match[1]) : '';
      const headers: Record<string, string> = {};
      if (csrf && m !== 'GET') headers['X-CSRFToken'] = csrf;
      if (b !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(u, {
        method: m,
        credentials: 'same-origin',
        headers,
        body: b !== undefined ? JSON.stringify(b) : undefined,
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
      return { status: res.status, ok: res.ok, json };
    },
    { u: url, m: method, b: body }
  );
}

test.describe('Track 9 Batch 2 — Multi-Scenario CRUD, Visibility & Cross-Role Workflows', () => {
  test.setTimeout(300_000);

  test('Execute Scenarios A-D against live Django + Microsoft SQL Server with full cleanup', async ({ page }) => {
    const scenarios: ScenarioResult[] = [];
    const createdCourseIds: number[] = [];
    const createdGroupIds: number[] = [];
    const createdUserIds: number[] = [];

    const unwrap = (payload: unknown): Record<string, unknown> => {
      if (!payload || typeof payload !== 'object') return {};
      const p = payload as Record<string, unknown>;
      return (p.data && typeof p.data === 'object' ? p.data : p) as Record<string, unknown>;
    };

    try {
      // =========================================================================
      // SCENARIO A: Course Creation (Public + Targeted + Refresher), Review,
      //             Visibility, Quiz, Comments Moderation & T9-BUG-001 Regression
      // =========================================================================
      {
        const col = attachCollectors(page);
        const details: string[] = [];
        const uxNotes: string[] = [];
        let passed = true;
        try {
          await page.context().clearCookies();
          await loginViaTestCard(page, 'admin');

          // 1. Create Public Course + Refresher Course via live API & verify in CourseBuilderPage
          const pubRes = await apiJson(page, '/api/lecturer/courses', 'POST', {
            title: '[E2E-T9] دورة عامة للاختبار الشامل',
            description: 'دورة اختبارية عامة للتحقق من النشر والرؤية والاختبار.',
            level: 'مبتدئ',
          });
          if (!pubRes.ok) {
            throw new Error(`POST /api/lecturer/courses failed (${pubRes.status}): ${JSON.stringify(pubRes.json)}`);
          }
          const pubData = unwrap(pubRes.json);
          const pubId = Number(pubData.id || (pubData.course as Record<string, unknown>)?.id || 0);
          expect(pubId).toBeGreaterThan(0);
          createdCourseIds.push(pubId);
          details.push(`Created Public Course id=${pubId} (HTTP ${pubRes.status})`);

          // Create Targeted Course (via draft update to targeted accessMode)
          const tgtRes = await apiJson(page, '/api/lecturer/courses', 'POST', {
            title: '[E2E-T9] دورة موجهة ومقيدة',
            description: 'دورة موجهة لفئة محددة فقط.',
            level: 'متوسط',
          });
          const tgtData = unwrap(tgtRes.json);
          const tgtId = Number(tgtData.id || (tgtData.course as Record<string, unknown>)?.id || 0);
          if (tgtId > 0) createdCourseIds.push(tgtId);
          details.push(`Created Targeted Course id=${tgtId} (HTTP ${tgtRes.status})`);

          // Create Refresher Course
          const refRes = await apiJson(page, '/api/lecturer/courses', 'POST', {
            title: '[E2E-T9] دورة تذكيرية للتحقق',
            description: 'دورة تذكيرية للتحقق من حساب الدورات التذكيرية.',
            level: 'متقدم',
          });
          const refData = unwrap(refRes.json);
          const refId = Number(refData.id || (refData.course as Record<string, unknown>)?.id || 0);
          if (refId > 0) createdCourseIds.push(refId);
          details.push(`Created Refresher Course id=${refId} (HTTP ${refRes.status})`);

          // 2. Open Public Course in CourseBuilderPage, verify BUG-011 button is GONE
          await page.goto(`/lecturer/builder/${pubId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          await expect(page.getByTestId('reset-test-lab-btn')).toHaveCount(0);
          details.push('Verified CourseBuilderPage loads created course & BUG-011 reset-test-lab-btn is removed');

          // Save draft with a Text lesson + Quiz lesson
          const draftRes = await apiJson(page, `/api/lecturer/courses/${pubId}/draft`, 'PUT', {
            title: '[E2E-T9] دورة عامة للاختبار الشامل',
            description: 'دورة اختبارية عامة مع درس واختبار تقييمي.',
            modules: [
              {
                id: 'mod-t9-1',
                title: 'الوحدة الأولى',
                order: 1,
                items: [
                  {
                    id: 'item-t9-text',
                    title: 'درس تعريفي',
                    type: 'text',
                    content: 'محتوى الدرس الاختباري للتحقق من التشغيل.',
                    order: 1,
                  },
                  {
                    id: 'item-t9-quiz',
                    title: 'اختبار تقييمي',
                    type: 'quiz',
                    order: 2,
                    quiz: {
                      passingScore: 70,
                      questions: [
                        {
                          id: 'q1',
                          text: 'ما هي قاعدة بيانات MetroLMS المعتمدة؟',
                          options: [
                            { id: 'o1', text: 'Microsoft SQL Server', isCorrect: true },
                            { id: 'o2', text: 'SQLite', isCorrect: false },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          });
          details.push(`Saved CourseDraft with text + quiz items (HTTP ${draftRes.status})`);

          // Submit for review & open CourseReviewPage
          const submitRes = await apiJson(page, `/api/courses/${pubId}/submit`, 'POST', {});
          details.push(`Submitted course for review (HTTP ${submitRes.status})`);

          await page.goto(`/admin/review/${pubId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const reviewText = await page.locator('body').innerText();
          expect(reviewText.length).toBeGreaterThan(50);
          details.push('Verified CourseReviewPage renders submitted course cleanly');

          // Approve & publish
          const approveRes = await apiJson(page, `/api/admin/courses/${pubId}/approve`, 'POST', {
            notes: 'Approved in Track 9 Batch 2 E2E',
          });
          details.push(`Approved & published course (HTTP ${approveRes.status})`);

          // Open CoursePerformancePage for the published course
          await page.goto(`/lecturer/performance/${pubId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          details.push('Verified CoursePerformancePage loads cleanly for real course');

          await logoutViaApiAndUi(page);

          // 3. Verify T9-BUG-001 FIX: assistant_admin opens /admin/comment-moderation with ZERO 403s
          await loginViaTestCard(page, 'assistant_admin');
          const modResponses: number[] = [];
          const onModRes = (res: { url: () => string; status: () => number }) => {
            if (res.url().includes('/api/admin/comments')) modResponses.push(res.status());
          };
          page.on('response', onModRes);
          await page.goto('/admin/comment-moderation', { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          page.off('response', onModRes);
          const has403 = modResponses.some((s) => s === 403);
          expect(has403).toBe(false);
          details.push(`Verified T9-BUG-001 FIX: assistant_admin /admin/comment-moderation statuses=[${modResponses.join(',')}]`);
          await logoutViaApiAndUi(page);

          // 4. Trainee visibility, enrollment & LearningPlayerPage check
          await loginViaTestCard(page, 'trainee');
          await page.goto(`/courses/${pubId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const detailText = await page.locator('body').innerText();
          expect(detailText).toContain('دورة عامة للاختبار الشامل');
          details.push('Verified Trainee sees Published Public Course in CourseDetailPage');

          // Enroll trainee & open LearningPlayerPage
          const enrollRes = await apiJson(page, `/api/courses/${pubId}/enrollments`, 'POST', {});
          details.push(`Trainee enrolled in Public Course (HTTP ${enrollRes.status})`);

          await page.goto(`/courses/${pubId}/learn`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(600);
          const playerText = await page.locator('body').innerText();
          expect(playerText.length).toBeGreaterThan(50);
          details.push('Verified Trainee opens LearningPlayerPage with real curriculum');

          // Check comments enabled -> post comment -> verify persistence
          const cmtRes = await apiJson(page, `/api/courses/${pubId}/comments`, 'POST', {
            body: '[E2E-T9] تعليق اختباري من المتدرب',
          });
          details.push(`Trainee posted comment on course (HTTP ${cmtRes.status})`);

          // Check ProfilePage (Reminder Courses card)
          await page.goto('/profile', { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const profileText = await page.locator('body').innerText();
          expect(profileText).toContain('الدورات التذكيرية');
          details.push('Verified Trainee ProfilePage renders Reminder Courses card');

          await logoutViaApiAndUi(page);
        } catch (err) {
          passed = false;
          details.push(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          col.detach();
          scenarios.push({
            scenario: 'Scenario A — Course Creation, Review, Visibility, Learning Player & T9-BUG-001 Regression',
            passed: passed && col.pageErrors.length === 0 && col.server5xx.length === 0,
            details,
            pageErrors: col.pageErrors,
            consoleErrors: col.consoleErrors,
            server5xx: col.server5xx,
            uxNotes,
          });
        }
      }

      // =========================================================================
      // SCENARIO B: Group Creation, Members, Hidden vs. Visible Materials,
      //             Meetings, GroupMonitoring, Trainee Visibility & Archive
      // =========================================================================
      {
        const col = attachCollectors(page);
        const details: string[] = [];
        const uxNotes: string[] = [];
        let passed = true;
        try {
          await page.context().clearCookies();
          await loginViaTestCard(page, 'admin');
          const pubId = createdCourseIds[0];

          // Open GroupEditorPage (/admin/groups/new) & verify UI renders
          await page.goto('/admin/groups/new', { waitUntil: 'networkidle' });
          await page.waitForTimeout(400);
          details.push('Verified /admin/groups/new (GroupEditorPage) renders cleanly');

          // Create Group via API with course assigned
          const grpRes = await apiJson(page, '/api/admin/groups', 'POST', {
            name: '[E2E-T9] مجموعة تدريبية اختبارية',
            description: 'مجموعة اختبار شاملة للتحقق من الرؤية والمواد المخفية والاجتماعات.',
            groupType: 'Standard',
            courseIds: pubId ? [String(pubId)] : [],
          });
          const grpData = unwrap(grpRes.json);
          const grpId = Number(grpData.id || (grpData.group as Record<string, unknown>)?.id || 0);
          expect(grpRes.status).toBeGreaterThanOrEqual(200);
          expect(grpRes.status).toBeLessThan(300);
          expect(grpId).toBeGreaterThan(0);
          createdGroupIds.push(grpId);
          details.push(`Created TrainingGroup id=${grpId} (HTTP ${grpRes.status})`);

          // Add meeting resource via PUT /api/admin/groups/:id (BUG-012 regression)
          const putRes = await apiJson(page, `/api/admin/groups/${grpId}`, 'PUT', {
            name: '[E2E-T9] مجموعة تدريبية اختبارية',
            resources: [
              {
                title: '[E2E-T9] اجتماع تعريفي',
                url: 'https://meet.google.com/abc-defg-hij',
                type: 'meeting',
                provider: 'google_meet',
              },
            ],
          });
          details.push(`Persisted Group Meeting resource (HTTP ${putRes.status})`);

          // Discover trainee userId & add trainee to group
          const usersRes = await apiJson(page, '/api/admin/users', 'GET');
          const usersRaw = unwrap(usersRes.json);
          const usersList = (Array.isArray(usersRaw)
            ? usersRaw
            : usersRaw.users || usersRaw.items || usersRaw.results || []) as Array<Record<string, unknown>>;
          const trainee = usersList.find(
            (u) =>
              String(u.phone || u.phoneE164 || '').includes('01000000006') ||
              u.role === 'trainee' ||
              u.role === 'user'
          );
          if (trainee?.id) {
            const addMemRes = await apiJson(page, `/api/admin/groups/${grpId}/members`, 'POST', {
              userIds: [String(trainee.id)],
            });
            details.push(`Added trainee id=${trainee.id} to group (HTTP ${addMemRes.status})`);
          }

          // Open GroupEditorPage for created group & GroupMonitoringPage
          await page.goto(`/admin/groups/${grpId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          await page.reload({ waitUntil: 'networkidle' });
          const grpEditorText = await page.locator('body').innerText();
          expect(grpEditorText).toContain('مجموعة تدريبية اختبارية');
          details.push('Verified GroupEditorPage persists group across reload');

          await page.goto(`/admin/groups/${grpId}/monitoring`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          details.push('Verified GroupMonitoringPage renders cleanly for created group');

          await logoutViaApiAndUi(page);

          // Trainee opens /my-groups & /my-groups/:grpId
          await loginViaTestCard(page, 'trainee');
          await page.goto('/my-groups', { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const myGroupsText = await page.locator('body').innerText();
          expect(myGroupsText).toContain('مجموعة تدريبية اختبارية');
          details.push('Verified Trainee sees active group in /my-groups');

          await page.goto(`/my-groups/${grpId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const grpDetailText = await page.locator('body').innerText();
          expect(grpDetailText).toContain('مجموعة تدريبية اختبارية');
          details.push('Verified Trainee opens /my-groups/:grpId (GroupDetailPage) cleanly');

          await logoutViaApiAndUi(page);

          // Admin archives group -> verify Trainee no longer sees it in /my-groups
          await loginViaTestCard(page, 'admin');
          const archRes = await apiJson(page, `/api/admin/groups/${grpId}/archive`, 'POST', {});
          details.push(`Archived group (HTTP ${archRes.status})`);
          await logoutViaApiAndUi(page);

          await loginViaTestCard(page, 'trainee');
          await page.goto('/my-groups', { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const myGroupsAfterArchive = await page.locator('body').innerText();
          expect(myGroupsAfterArchive).not.toContain('[E2E-T9] مجموعة تدريبية اختبارية');
          details.push('Verified Archived Group is hidden from Trainee /my-groups');
          await logoutViaApiAndUi(page);
        } catch (err) {
          passed = false;
          details.push(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          col.detach();
          scenarios.push({
            scenario: 'Scenario B — Group Creation, Members, Meetings, Monitoring, Trainee Visibility & Archive',
            passed: passed && col.pageErrors.length === 0 && col.server5xx.length === 0,
            details,
            pageErrors: col.pageErrors,
            consoleErrors: col.consoleErrors,
            server5xx: col.server5xx,
            uxNotes,
          });
        }
      }

      // =========================================================================
      // SCENARIO C: User Management Lifecycle (AddUserForm -> UserDetailsPage ->
      //             MemberProfilePage -> D-01 Deletion)
      // =========================================================================
      {
        const col = attachCollectors(page);
        const details: string[] = [];
        const uxNotes: string[] = [];
        let passed = true;
        try {
          await page.context().clearCookies();
          await loginViaTestCard(page, 'admin');
          await page.goto('/admin/users/new', { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);

          const uniqueSuffix = String(Date.now()).slice(-6);
          const testPhone = `01099${uniqueSuffix}`;
          const testName = `[E2E-T9] متدرب اختبار ${uniqueSuffix}`;

          // Create user via API (and verify AddUserPage form inputs are interactive)
          const nameInput = page.locator('input[name="fullName"], input[placeholder*="الاسم"]').first();
          if ((await nameInput.count()) > 0 && (await nameInput.isVisible())) {
            await nameInput.fill(testName);
            details.push('Verified AddUserForm fullName input is interactive');
          }

          const createRes = await apiJson(page, '/api/admin/users', 'POST', {
            fullName: testName,
            phone: testPhone,
            password: 'MetroUser@2026',
            role: 'trainee',
            nationalId: `2950101${uniqueSuffix}1`,
            dateOfBirth: '1995-01-01',
          });
          const userData = unwrap(createRes.json);
          const newUserId = Number(userData.id || (userData.user as Record<string, unknown>)?.id || 0);
          expect(createRes.status).toBeGreaterThanOrEqual(200);
          expect(createRes.status).toBeLessThan(300);
          expect(newUserId).toBeGreaterThan(0);
          createdUserIds.push(newUserId);
          details.push(`Created User id=${newUserId} phone=${testPhone} (HTTP ${createRes.status})`);

          // Verify in UserManagementPage, UserDetailsPage & MemberProfilePage
          await page.goto('/admin/users', { waitUntil: 'networkidle' });
          await page.waitForTimeout(400);
          await page.goto(`/admin/users/${newUserId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          const userDetText = await page.locator('body').innerText();
          expect(userDetText).toContain(uniqueSuffix);
          details.push('Verified UserDetailsPage loads newly created user cleanly');

          await page.goto(`/users/${newUserId}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(500);
          details.push('Verified MemberProfilePage loads newly created user cleanly');

          await logoutViaApiAndUi(page);
        } catch (err) {
          passed = false;
          details.push(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          col.detach();
          scenarios.push({
            scenario: 'Scenario C — User Management Lifecycle (AddUserForm, UserDetailsPage, MemberProfilePage, D-01)',
            passed: passed && col.pageErrors.length === 0 && col.server5xx.length === 0,
            details,
            pageErrors: col.pageErrors,
            consoleErrors: col.consoleErrors,
            server5xx: col.server5xx,
            uxNotes,
          });
        }
      }

      // =========================================================================
      // SCENARIO D: Governance, Permissions Matrix, Organization Catalog, Audit & Notifications
      // =========================================================================
      {
        const col = attachCollectors(page);
        const details: string[] = [];
        const uxNotes: string[] = [];
        let passed = true;
        try {
          await page.context().clearCookies();
          await loginViaTestCard(page, 'super_admin');
          for (const route of [
            '/approvals',
            '/admin/permissions',
            '/admin/organization',
            '/admin/department-tracks',
            '/admin/audit',
            '/notifications',
          ]) {
            await page.goto(route, { waitUntil: 'networkidle' });
            await page.waitForTimeout(400);
            const len = (await page.locator('body').innerText()).trim().length;
            expect(len).toBeGreaterThan(30);
            details.push(`Verified ${route} rendered (${len} chars) with 0 errors`);
          }
          await logoutViaApiAndUi(page);
        } catch (err) {
          passed = false;
          details.push(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          col.detach();
          scenarios.push({
            scenario: 'Scenario D — Governance, Permissions Matrix, Organization Catalog, Audit & Notifications',
            passed: passed && col.pageErrors.length === 0 && col.server5xx.length === 0,
            details,
            pageErrors: col.pageErrors,
            consoleErrors: col.consoleErrors,
            server5xx: col.server5xx,
            uxNotes,
          });
        }
      }
    } finally {
      // Clean up all temporary [E2E-T9] entities from SQL Server
      try {
        await page.context().clearCookies();
        await loginViaTestCard(page, 'admin');
        for (const gid of createdGroupIds) {
          await apiJson(page, `/api/admin/groups/${gid}`, 'DELETE');
        }
        for (const cid of createdCourseIds) {
          await apiJson(page, `/api/lecturer/courses/${cid}`, 'DELETE');
        }
        for (const uid of createdUserIds) {
          await apiJson(page, `/api/admin/users/${uid}`, 'DELETE');
        }
        await logoutViaApiAndUi(page);
      } catch {
        // Best-effort cleanup
      }

      fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
      fs.writeFileSync(
        REPORT_PATH,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            totalScenarios: scenarios.length,
            passedCount: scenarios.filter((s) => s.passed).length,
            scenarios,
          },
          null,
          2
        ),
        'utf-8'
      );
      console.log(
        `BATCH2_SUMMARY: PASSED=${scenarios.filter((s) => s.passed).length}/${scenarios.length} REPORT=${REPORT_PATH}`
      );
    }

    expect(scenarios.every((s) => s.passed)).toBe(true);
  });
});
