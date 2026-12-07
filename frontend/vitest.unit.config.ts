import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

/**
 * Track 6 Pure Frontend Unit & Component Test Configuration.
 *
 * Includes all 34 non-MSW unit, domain, component, and security regression test files.
 * Legacy MSW / inMemoryStore prototype integration tests (76 files) are preserved on disk
 * under `src/test/` for historical reference and are intentionally excluded here because
 * MSW was officially retired after backend integration; real integration testing is
 * performed via Playwright E2E against live Django + Microsoft SQL Server (`npm run test:e2e`).
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@/mocks': path.resolve(__dirname, '../Demo/mocks'),
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    testTimeout: 10000,
    include: [
      'src/test/components.test.tsx',
      'src/test/content-editor-preview.test.tsx',
      'src/test/course-authorization.test.ts',
      'src/test/course-builder-additions.test.tsx',
      'src/test/course-builder-refresher.test.tsx',
      'src/test/course-whatsapp-inheritance.test.tsx',
      'src/test/dashboard-carousel.test.tsx',
      'src/test/developer-surface-protection.test.tsx',
      'src/test/egypt-mobile-validation.test.tsx',
      'src/test/error-messages-and-sanitization.test.ts',
      'src/test/foundation.test.ts',
      'src/test/group-member-removal-modal.test.tsx',
      'src/test/leadership-titles-catalog.test.tsx',
      'src/test/organization-catalog-resolve.test.tsx',
      'src/test/org-structure-hierarchy.test.tsx',
      'src/test/password-ux-policy.test.tsx',
      'src/test/progress.test.ts',
      'src/test/protected-media-stream.test.tsx',
      'src/test/review-notification-resolved-guard.test.tsx',
      'src/test/role-preview.test.tsx',
      'src/test/route-error-boundary.test.tsx',
      'src/test/security-audit-super-admin-access.test.tsx',
      'src/test/shell.test.tsx',
      'src/test/sidebar-compact-navigation.test.tsx',
      'src/test/sprint01-security-remediation.test.tsx',
      'src/test/sprint02-contract-remediation.test.tsx',
      'src/test/super-admin-parity-and-hooks-fix.test.tsx',
      'src/test/three-way-rebase.test.ts',
      'src/test/toast.test.tsx',
      'src/test/tooltip.test.tsx',
      'src/test/track05-frontend-reliability.test.tsx',
      'src/test/training-groups-domain.test.ts',
      'src/test/user-status-update-crash-fix.test.tsx',
      'src/test/video-embed-policy.test.tsx',
      'src/test/video-experiments-lab.test.tsx',
      'src/test/video-player-recovery.test.tsx',
      'src/test/youtube-player.test.tsx',
    ],
  },
});
