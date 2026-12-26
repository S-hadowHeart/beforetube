#!/usr/bin/env node
// Point the repository's documentation, templates, and default links at your
// GitHub repository. Run once before publishing:
//
//   node scripts/configure-repo.mjs your-name/beforetube
//
// It replaces the placeholder "OWNER/beforetube" in text files with the given
// "owner/repo" slug. You can also override the site URL and repository at
// runtime with PUBLIC_URL and REPO_URL environment variables.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = fileURLToPath(import.meta.url);
const PLACEHOLDER = 'OWNER/beforetube';

const TEXT_EXTENSIONS = new Set([
  '.md', '.yml', '.yaml', '.html', '.js', '.mjs', '.json', '.txt', '.xml', '.css',
  '.java', '.cpp', '.h', '.sh', '.properties', '.gradle', '.cff', '.toml',
]);
const TEXT_NAMES = new Set(['LICENSE', 'Dockerfile', '.dockerignore', '.gitignore']);
const SKIP_DIRS = new Set(['.git', 'node_modules', 'data', 'dist', 'public/media', 'android/build', '.cache']);

const slug = process.argv[2];
if (!slug || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) {
  console.error('Usage: node scripts/configure-repo.mjs <owner>/<repo>');
  console.error('Example: node scripts/configure-repo.mjs octocat/beforetube');
  process.exit(1);
}

function shouldSkipDir(relative) {
  return SKIP_DIRS.has(relative) || relative.startsWith('android/keystore') || relative.startsWith('public/media');
}

async function* walk(dir, relative = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!shouldSkipDir(rel)) yield* walk(full, rel);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTENSIONS.has(ext) || TEXT_NAMES.has(entry.name)) yield { full, rel };
    }
  }
}

let changed = 0;
for await (const { full, rel } of walk(ROOT)) {
  if (full === SELF) continue;
  const before = await readFile(full, 'utf8');
  if (!before.includes(PLACEHOLDER)) continue;
  const after = before.split(PLACEHOLDER).join(slug);
  await writeFile(full, after);
  changed += 1;
  console.log(`updated ${rel}`);
}

if (changed === 0) {
  console.log(`No "${PLACEHOLDER}" placeholders found — nothing to change.`);
} else {
  console.log(`\nDone. ${changed} file(s) now point to https://github.com/${slug}`);
  console.log('Next: check the diff, then commit. Set PUBLIC_URL when you deploy so canonical/OG URLs use your domain.');
}
