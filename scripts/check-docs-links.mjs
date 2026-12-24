#!/usr/bin/env node
/**
 * Check that every link to the official docs site still points at a published page.
 *
 * The skills link to https://thinglinks.mqttsnet.com instead of copying it, so a renamed or
 * removed page breaks them silently. The site publishes its page list at /llms.txt; every docs
 * URL found in the repo's markdown (with or without the `.md` suffix) must appear there.
 *
 * Needs network, so it is not part of `validate.mjs` / CI:
 *   node scripts/check-docs-links.mjs              # compare with the live llms.txt
 *   node scripts/check-docs-links.mjs ./llms.txt   # compare with a saved copy
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://thinglinks.mqttsnet.com';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const saved = process.argv[2];
let index;
if (saved) {
  index = readFileSync(saved, 'utf8');
} else {
  const res = await fetch(`${SITE}/llms.txt`);
  if (!res.ok) {
    console.error(`❌ ${SITE}/llms.txt returned HTTP ${res.status}`);
    process.exit(1);
  }
  index = await res.text();
}

const URL_RE = /https:\/\/thinglinks\.mqttsnet\.com(\/[^\s)\]>"'`|]*)?/g;
const pages = new Set();
for (const m of index.matchAll(URL_RE)) pages.add((m[1] ?? '/').split('#')[0].replace(/\.md$/, ''));
if (pages.size < 50) {
  console.error(`❌ only ${pages.size} pages found in llms.txt — its format may have changed`);
  process.exit(1);
}

const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.md')) files.push(p);
  }
};
walk(ROOT);

const NOT_PAGES = new Set(['', '/', '/llms.txt', '/llms-full.txt']);
let checked = 0;
let bad = 0;
for (const file of files) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      for (const m of line.matchAll(URL_RE)) {
        const path = (m[1] ?? '').split('#')[0].replace(/[.,;:。,;:]+$/, '');
        if (NOT_PAGES.has(path)) continue;
        checked++;
        if (!pages.has(path.replace(/\.md$/, ''))) {
          console.error(`  ✗ ${file.slice(ROOT.length + 1)}:${i + 1} ${SITE}${path} is not in llms.txt`);
          bad++;
        }
      }
    });
}

console.log(bad ? `\n❌ ${bad} of ${checked} docs link(s) broken` : `✅ ${checked} docs link(s) resolve (${pages.size} pages)`);
process.exit(bad ? 1 : 0);
