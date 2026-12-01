import { zh } from '../src/i18n/dict/zh';
import { en } from '../src/i18n/dict/en';
import { NavSectionId } from '../src/constants';

function extractKeysAndPlaceholders(obj: any, prefix = ''): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const key of Object.keys(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    const val = obj[key];
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const nested = extractKeysAndPlaceholders(val, fullKey);
      for (const [k, v] of nested) {
        map.set(k, v);
      }
    } else if (typeof val === 'string') {
      const matches = val.match(/\{[a-zA-Z0-9_]+\}/g) || [];
      map.set(fullKey, matches.sort());
    }
  }
  return map;
}

const zhMap = extractKeysAndPlaceholders(zh);
const enMap = extractKeysAndPlaceholders(en);

let errors = 0;

// 1. Check for keys in zh missing in en
for (const key of zhMap.keys()) {
  if (!enMap.has(key)) {
    console.error(`❌ [i18n Error] Missing English key for: "${key}"`);
    errors++;
  }
}

// 2. Check for keys in en missing in zh
for (const key of enMap.keys()) {
  if (!zhMap.has(key)) {
    console.error(`❌ [i18n Error] Extra English key not in Chinese: "${key}"`);
    errors++;
  }
}

// 3. Check placeholder token parity
for (const [key, zhPlaceholders] of zhMap) {
  const enPlaceholders = enMap.get(key);
  if (enPlaceholders) {
    const zhStr = zhPlaceholders.join(',');
    const enStr = enPlaceholders.join(',');
    if (zhStr !== enStr) {
      console.warn(
        `⚠️ [i18n Warning] Placeholder mismatch for "${key}": ZH=[${zhStr}] vs EN=[${enStr}]`,
      );
    }
  }
}

// 4. Check that every navigation section has a header breadcrumb title in BOTH
// dictionaries. A key missing from both dictionaries passes the parity checks
// above but makes Header.tsx silently fall back to the Overview title.
const requiredSections = Object.values(NavSectionId) as string[];
const titleDictionaries = [
  ['ZH', zh.header.titles],
  ['EN', en.header.titles],
] as const;

for (const [dictName, titles] of titleDictionaries) {
  const titleMap = titles as Record<string, string>;
  for (const section of requiredSections) {
    const title = titleMap[section];
    if (typeof title !== 'string' || title.trim().length === 0) {
      console.error(
        `❌ [i18n Error] Missing header.titles.${section} in ${dictName} (route breadcrumb would fall back to "Overview")`,
      );
      errors++;
    }
  }
  for (const section of Object.keys(titleMap)) {
    if (!requiredSections.includes(section)) {
      console.error(
        `❌ [i18n Error] header.titles.${section} in ${dictName} does not match any NavSectionId`,
      );
      errors++;
    }
  }
}

if (errors > 0) {
  console.error(`\n💥 Total i18n dictionary errors: ${errors}`);
  process.exit(1);
} else {
  console.log(
    `✅ All ${zhMap.size} i18n keys are 100% synchronized across ZH & EN; ` +
      `all ${requiredSections.length} route breadcrumbs are present!`,
  );
}
