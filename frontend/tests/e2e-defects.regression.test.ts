import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { en } from '../src/i18n/dict/en';
import { zh } from '../src/i18n/dict/zh';
import { NavSectionId } from '../src/constants';

const readSource = (relativePath: string) =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8');
const readScript = (relativePath: string) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

test('every navigation route has a localized breadcrumb title', () => {
  const sections = Object.values(NavSectionId);
  const zhTitles = zh.header.titles as Record<string, string>;
  const enTitles = en.header.titles as Record<string, string>;

  assert.equal(sections.length, 20);
  for (const section of sections) {
    assert.ok(zhTitles[section]?.trim(), `missing ZH title for ${section}`);
    assert.ok(enTitles[section]?.trim(), `missing EN title for ${section}`);
    assert.notEqual(zhTitles[section], enTitles[section], `${section} must be translated`);
  }
});

test('i18n check fails when a route breadcrumb is missing', () => {
  const script = readScript('scripts/check-i18n.ts');
  assert.match(script, /NavSectionId/);
  assert.match(script, /Missing header\.titles/);
  assert.match(script, /requiredSections\.length/);
});

test('header reads the build-time version instead of a hardcoded fallback', () => {
  const header = readSource('components/Header.tsx');
  const viteConfig = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');

  assert.doesNotMatch(header, /0\.2\.9/);
  assert.match(header, /__APP_VERSION__/);
  assert.match(viteConfig, /__APP_VERSION__: JSON\.stringify\(appVersion\)/);
  assert.match(viteConfig, /package\.json/);
  assert.doesNotMatch(header, /themeToggleTip/);
});

test('theme selector has an accurate accessible name and locale-independent shortcuts', () => {
  const header = readSource('components/Header.tsx');

  assert.match(header, /aria-label=\{t\(\)\.common\.themeSelectLabel\}/);
  assert.match(header, /onKeyDown=\{handleThemeKeyDown\}/);
  assert.match(header, /s: ThemeMode\.SYSTEM/);
  assert.match(header, /d: ThemeMode\.DARK/);
  assert.match(header, /l: ThemeMode\.LIGHT/);
});

test('battery panel localizes raw pmset state and duration strings', () => {
  const disks = readSource('components/DisksHardware.tsx');

  assert.match(disks, /powerStateLabel\(\)/);
  assert.match(disks, /timeRemainingLabel\(\)/);
  assert.doesNotMatch(disks, /\{battery\(\)\?\.state\}/);
  assert.doesNotMatch(disks, /\{battery\(\)\?\.time_remaining/);
  assert.match(disks, /stateCharging/);
  assert.match(disks, /timeRemainingHoursMinutes/);

  const zhDisks = zh.disks as Record<string, string>;
  const enDisks = en.disks as Record<string, string>;
  for (const key of [
    'stateCharging',
    'stateCharged',
    'stateDischarging',
    'stateAcPower',
    'stateUnknown',
    'timeRemainingHoursMinutes',
    'timeRemainingMinutes',
  ]) {
    assert.ok(zhDisks[key], `missing ZH disks.${key}`);
    assert.ok(enDisks[key], `missing EN disks.${key}`);
  }
});

test('git radar never renders a malformed github.com link', () => {
  const gitRadar = readSource('components/GitRadar.tsx');

  assert.match(gitRadar, /const githubUsername = \(\)/);
  assert.match(gitRadar, /<Show when=\{githubUsername\(\)\}>/);
  assert.match(gitRadar, /authStatusLabel\(\)/);
  assert.doesNotMatch(gitRadar, /github\.status_text \|\|/);
});

test('git radar auth state is localized through a machine-readable code', () => {
  const gitRadar = readSource('components/GitRadar.tsx');
  const types = readSource('types/index.ts');
  const backend = readFileSync(
    new URL('../../src/types.rs', import.meta.url),
    'utf8',
  );

  assert.match(gitRadar, /case 'active':/);
  assert.match(gitRadar, /case 'token_expired':/);
  assert.match(types, /status_code\?: string/);
  assert.match(backend, /pub status_code: String/);
});

test('macOS shipped commands have a dedicated bilingual filter', () => {
  const zhCats = zh.shellAudit.cmdCategories as Record<string, string>;
  const enCats = en.shellAudit.cmdCategories as Record<string, string>;
  assert.ok(zhCats['macos-native']?.trim());
  assert.ok(enCats['macos-native']?.trim());
  assert.notEqual(zhCats['macos-native'], enCats['macos-native']);

  const view = readSource('components/ShellAuditView.tsx');
  const types = readSource('types/index.ts');
  const report = readFileSync(
    new URL('../../src/collectors/shell_inventory/report.rs', import.meta.url),
    'utf8',
  );

  assert.match(view, /'macos-native'/);
  assert.match(view, /item\.is_macos_native/);
  assert.match(types, /is_macos_native: boolean/);
  assert.match(report, /\("macos-native", "Mac 本地自带"\)/);
  assert.match(report, /\("macos-native", "macOS built-in"\)/);
  assert.match(report, /c\.is_macos_native/);
});
