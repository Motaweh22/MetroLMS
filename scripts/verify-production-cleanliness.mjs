#!/usr/bin/env node
/**
 * Production Artifact Cleanliness Scanner (MFR-45 / Track 3 / Gate B)
 *
 * GOVERNANCE DIRECTIVE:
 * This script verifies that the compiled genuine production distribution directory
 * (default: frontend/dist) contains zero test-card credentials, deprecated MSW mock
 * stores, synthetic fixture identities, or hardcoded client-side Developer fallback IDs.
 *
 * OWNER-APPROVED PRESERVED PLATFORM ROLE:
 * The `developer` role and its generic Arabic display label `مطور النظام` are an
 * approved operational platform role managed exclusively by Django server-side sessions.
 * Therefore:
 * - Legitimate generic role labels (`developer`, `super_admin`, `مطور النظام`) are ALLOWED.
 * - Synthetic test-card persona names (`مطور النظام (تجريبي)`), hardcoded fixture IDs
 *   (`USR_DEV_001`, `USR_SUPER_001`, `USR_TEST_*`), test passwords (`MetroTest@2026`,
 *   `MetroTest*2026!`), `ROLE_TEST_ACCOUNTS`, `inMemoryStore`, `mockServiceWorker.js`,
 *   and `mock_jwt_` tokens are STRICTLY PROHIBITED in genuine production bundles.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const PROHIBITED_FINGERPRINTS = [
  // ── Synthetic Developer Fixture Fingerprints (Hardcoded IDs / Fake Emails / Test Persona) ──
  { pattern: /USR_DEV_001/i, name: 'Hardcoded Synthetic Developer ID (USR_DEV_001)' },
  { pattern: /developer_internal/i, name: 'Synthetic Developer Fixture Username (developer_internal)' },
  { pattern: /developer\.metro@internal\.local/i, name: 'Synthetic Developer Fixture Email (developer.metro@internal.local)' },
  { pattern: /مطور النظام\s*\(تجريبي\)/u, name: 'Synthetic Test-Card Developer Persona (مطور النظام (تجريبي))' },
  { pattern: /(?<!2)01000000000(?!\d)/, name: 'Synthetic Developer Fixture Phone Number (01000000000)' },
  { pattern: /كبير مهندسي النظام/u, name: 'Synthetic Developer Fixture Job Title (كبير مهندسي النظام)' },
  { pattern: /هندسة البرمجيات والتطوير/u, name: 'Synthetic Developer Fixture Department (هندسة البرمجيات والتطوير)' },

  // ── Synthetic Super Admin Fixture Fingerprints ─────────────────────────────────────────────
  { pattern: /USR_SUPER_001/i, name: 'Synthetic Super Admin Fixture ID (USR_SUPER_001)' },
  { pattern: /super_admin_demo/i, name: 'Synthetic Super Admin Fixture Username (super_admin_demo)' },
  { pattern: /superadmin@cairo-metro\.com/i, name: 'Synthetic Super Admin Fixture Email (superadmin@cairo-metro.com)' },
  { pattern: /ياسين رضوان/u, name: 'Synthetic Super Admin Fixture Persona Name (م. ياسين رضوان)' },
  { pattern: /(?<!\d)01000000001(?!\d)/, name: 'Synthetic Super Admin Fixture Phone Number (01000000001)' },
  { pattern: /المسؤول الأعلى للأنظمة/u, name: 'Synthetic Super Admin Fixture Job Title (المسؤول الأعلى للأنظمة)' },

  // ── Synthetic Isolated Test Persona IDs & Passwords ────────────────────────────────────────
  { pattern: /USR_TEST_(SUPER|ADMIN|AST|LEC|TRN)_001/i, name: 'Synthetic Isolated Test Persona ID (USR_TEST_*)' },
  { pattern: /MetroTest(SuperAdmin|Admin|AssistantAdmin|Lecturer|Trainee)2026!/, name: 'Synthetic Isolated Test Persona Password' },

  // ── Test-Card Credentials, Registry & Deprecated MSW Mock Infrastructure (BUG-002) ─────────
  { pattern: /MetroTest@2026/, name: 'Hardcoded Test-Card Password (MetroTest@2026)' },
  { pattern: /ROLE_TEST_ACCOUNTS/, name: 'Test-Card Account Registry (ROLE_TEST_ACCOUNTS)' },
  { pattern: /inMemoryStore/, name: 'Deprecated MSW In-Memory Store (inMemoryStore)' },
  { pattern: /mockServiceWorker\.js/i, name: 'Deprecated MSW Service Worker Reference (mockServiceWorker.js)' },
  { pattern: /mock_jwt_/, name: 'Deprecated MSW Mock JWT Prefix (mock_jwt_)' },
];

/**
 * Recursively scans a directory for files.
 * @param {string} dir
 * @param {string[]} [fileList]
 * @returns {string[]}
 */
export function getAllFiles(dir, fileList = []) {
  if (!fs.existsSync(dir)) return fileList;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      getAllFiles(fullPath, fileList);
    } else if (entry.isFile()) {
      fileList.push(fullPath);
    }
  }
  return fileList;
}

/**
 * Scans a target directory for prohibited fixture fingerprints.
 * @param {string} targetDir
 * @returns {{ clean: boolean, scannedCount: number, violations: Array<{ file: string, rule: string, line: number, snippet: string }> }}
 */
export function scanDirectory(targetDir) {
  const resolvedDir = path.resolve(targetDir);
  if (!fs.existsSync(resolvedDir)) {
    return {
      clean: false,
      scannedCount: 0,
      violations: [
        {
          file: resolvedDir,
          rule: 'Target Directory Not Found',
          line: 0,
          snippet: `Directory does not exist: ${resolvedDir}. Ensure production build has executed.`,
        },
      ],
    };
  }

  const files = getAllFiles(resolvedDir);
  const violations = [];
  let scannedCount = 0;

  for (const filePath of files) {
    // Fail immediately if mockServiceWorker.js artifact exists in dist/
    if (path.basename(filePath).toLowerCase() === 'mockserviceworker.js') {
      violations.push({
        file: path.relative(resolvedDir, filePath),
        rule: 'Deprecated MSW Service Worker Artifact (mockServiceWorker.js)',
        line: 0,
        snippet: 'mockServiceWorker.js must not exist in genuine production dist/',
      });
      continue;
    }

    const ext = path.extname(filePath).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.css', '.html', '.map', '.txt', '.json'].includes(ext)) {
      continue;
    }

    scannedCount++;
    const content = fs.readFileSync(filePath, 'utf8');

    for (const { pattern, name } of PROHIBITED_FINGERPRINTS) {
      if (pattern.test(content)) {
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (pattern.test(lines[i])) {
            violations.push({
              file: path.relative(resolvedDir, filePath),
              rule: name,
              line: i + 1,
              snippet: lines[i].trim().slice(0, 120),
            });
            break;
          }
        }
      }
    }
  }

  return {
    clean: violations.length === 0,
    scannedCount,
    violations,
  };
}

// CLI entry point
const isDirectCli = Boolean(
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
);

if (isDirectCli) {
  const target = process.argv[2] || path.resolve(process.cwd(), 'frontend/dist');
  console.log(`\n============================================================`);
  console.log(`MetroLMS — Production Bundle Cleanliness Scanner (MFR-45 / Track 3)`);
  console.log(`Scanning target: ${target}`);
  console.log(`============================================================\n`);

  const result = scanDirectory(target);

  console.log(`Scanned ${result.scannedCount} production asset(s).`);

  if (result.clean) {
    console.log(`\x1b[32m✔ SUCCESS: Zero prohibited test credentials, mock stores, or synthetic fixture fingerprints found.\x1b[0m\n`);
    process.exit(0);
  } else {
    console.error(`\x1b[31m✖ FAILURE: Prohibited artifact(s) detected in production bundle!\x1b[0m\n`);
    for (const v of result.violations) {
      console.error(`  [!] ${v.rule}`);
      console.error(`      File: ${v.file}:${v.line}`);
      console.error(`      Snippet: ${v.snippet}\n`);
    }
    process.exit(1);
  }
}
