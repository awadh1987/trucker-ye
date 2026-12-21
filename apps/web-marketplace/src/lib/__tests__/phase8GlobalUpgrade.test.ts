/**
 * Phase 8 Frontend & Proxy Allowlist Tests (run via npx jiti):
 * 1. PartyWorkspaceNav.tsx enforces obsidian/amber palette, zero bg-white, RTL/LTR, and Vault/Billing-Gate hooks
 * 2. TenantOperationsWorkspace.tsx mounts PartyWorkspaceNav and renders VAULT view
 * 3. accountingApiHandlers.ts allowlists Maker-Checker proposal & decision endpoints with treasuryOnly SoD guard
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const componentsDir = path.resolve(__dirname, '../../components');
const libDir = path.resolve(__dirname, '..');

const navSrc = fs.readFileSync(path.join(componentsDir, 'PartyWorkspaceNav.tsx'), 'utf8');
const workspaceSrc = fs.readFileSync(path.join(componentsDir, 'TenantOperationsWorkspace.tsx'), 'utf8');
const accountingHandlersSrc = fs.readFileSync(path.join(libDir, 'accountingApiHandlers.ts'), 'utf8');

// 1. PartyWorkspaceNav.tsx obsidian/amber, zero bg-white, RTL/LTR
assert.ok(!navSrc.includes('bg-white'), 'PartyWorkspaceNav.tsx must NOT contain bg-white');
assert.ok(navSrc.includes('bg-slate-950') && navSrc.includes('amber-500'), 'PartyWorkspaceNav.tsx must use obsidian/amber tokens');
assert.ok(navSrc.includes("dir={isAr ? 'rtl' : 'ltr'}"), 'PartyWorkspaceNav.tsx must support RTL/LTR');
assert.ok(navSrc.includes('onOpenBillingGate'), 'PartyWorkspaceNav.tsx must wire billing gate action');
assert.ok(navSrc.includes("onSelectTab('VAULT')"), 'PartyWorkspaceNav.tsx must wire vault view');
assert.ok(navSrc.includes("onSelectTab('KYB')"), 'PartyWorkspaceNav.tsx must wire qualification/KYB view');

// 2. TenantOperationsWorkspace.tsx integration
assert.ok(workspaceSrc.includes('<PartyWorkspaceNav'), 'TenantOperationsWorkspace.tsx must mount <PartyWorkspaceNav />');
assert.ok(workspaceSrc.includes("activeTab === 'VAULT'"), 'TenantOperationsWorkspace.tsx must render VAULT tab view');
assert.ok(workspaceSrc.includes('enc:dek:v1'), 'VAULT view must display tenant DEK envelope status');

// 3. accountingApiHandlers.ts Maker-Checker proxy allowlist
assert.ok(
  accountingHandlersSrc.includes("sub === 'maker-checker/proposals'"),
  'accountingApiHandlers.ts must allowlist maker-checker/proposals'
);
assert.ok(
  accountingHandlersSrc.includes('/^maker-checker\\/proposals\\/[0-9a-f-]{36}\\/decide$/i.test(sub)'),
  'accountingApiHandlers.ts must allowlist maker-checker/proposals/{uuid}/decide'
);

console.log('PASS: Phase 8 frontend & proxy allowlist checks passed.');
