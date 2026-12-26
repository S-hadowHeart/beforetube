#!/usr/bin/env node
// Builds the static GitHub Pages overview site into a folder (default
// .cache/pages). GitHub Pages can only host static files, so this site is a
// landing page + the About / Android / Privacy pages with all links and
// metadata rewritten for Pages. The real app still runs on Node.js.
//
//   node scripts/build-pages.mjs [--out <dir>] [--site <url>] [--repo <url>]
//
// Defaults target https://s-hadowheart.github.io/beforetube/ and
// https://github.com/S-hadowHeart/beforetube. Override with --site/--repo or
// the PAGES_URL / REPO_URL environment variables (for example after renaming
// the repository or adding a custom domain).

import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SITE = 'https://s-hadowheart.github.io/beforetube';
const DEFAULT_REPO = 'https://github.com/S-hadowHeart/beforetube';

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const outDir = path.resolve(arg('--out') || process.env.PAGES_OUT || path.join(ROOT, '.cache', 'pages'));
const siteUrl = String(arg('--site') || process.env.PAGES_URL || DEFAULT_SITE).replace(/\/+$/, '');
const repoUrl = String(arg('--repo') || process.env.REPO_URL || DEFAULT_REPO).replace(/\/+$/, '');

if (outDir === ROOT || outDir === path.dirname(ROOT) || outDir === path.parse(outDir).root) {
  console.error(`Refusing to use ${outDir} as the output folder.`);
  process.exit(1);
}

const ASSETS = [
  ['public/favicon.ico', 'favicon.ico'],
  ['public/favicon.svg', 'favicon.svg'],
  ['public/og-image.png', 'og-image.png'],
  ['public/icons/apple-touch-icon.png', 'icons/apple-touch-icon.png'],
  ['public/icons/favicon-32.png', 'icons/favicon-32.png'],
  ['public/icons/icon-192.png', 'icons/icon-192.png'],
  ['public/icons/icon-512.png', 'icons/icon-512.png'],
  ['public/icons/icon-maskable-512.png', 'icons/icon-maskable-512.png'],
  ['public/media/screenshot-home.png', 'media/screenshot-home.png'],
  ['public/media/screenshot-watch.png', 'media/screenshot-watch.png'],
  ['public/media/screenshot-channel.png', 'media/screenshot-channel.png'],
  ['public/media/screenshot-library.png', 'media/screenshot-library.png'],
  ['public/media/screenshot-android.png', 'media/screenshot-android.png'],
];

function rewritePage(name, source) {
  let s = source;

  // Metadata and structured data first (these keep clean URLs on the Pages site).
  s = s.split('{{SITE_URL}}/about').join(`${siteUrl}/about.html`);
  s = s.split('{{SITE_URL}}/android').join(`${siteUrl}/android.html`);
  s = s.split('{{SITE_URL}}/privacy').join(`${siteUrl}/privacy.html`);
  s = s.split('{{SITE_URL}}').join(siteUrl);
  s = s.split('{{REPO_URL}}').join(repoUrl);
  s = s.split('{{RELEASES_URL}}').join(`${repoUrl}/releases/latest`);
  s = s.split('{{ISSUES_URL}}').join(`${repoUrl}/issues`);

  // Downloads go straight to the latest GitHub release assets.
  s = s
    .split('href="/download/beforetube-android.apk"')
    .join(`href="${repoUrl}/releases/latest/download/beforetube-android.apk"`);
  s = s
    .split('href="/download/beforetube-android.apk.sha256"')
    .join(`href="${repoUrl}/releases/latest/download/beforetube-android.apk.sha256"`);

  // A service worker/manifest/PWA install prompt needs the hosted Node app,
  // which does not exist on Pages; drop those progressive-enhancement hooks.
  s = s.replace(/[ \t]*<link rel="manifest" href="\/manifest\.webmanifest" \/>\r?\n/g, '');
  s = s.replace(/[ \t]*<script src="\/js\/site\.js" defer><\/script>\r?\n?/g, '');

  // Root-relative links -> static pages / landing-page anchors.
  s = s.split('href="/#/about"').join('href="about.html"');
  s = s.split('href="/#/"').join('href="index.html#run"');
  s = s.split('href="/about#install-steps"').join('href="about.html#install-steps"');
  s = s.split('href="/about"').join('href="about.html"');
  s = s.split('href="/android"').join('href="android.html"');
  s = s.split('href="/privacy"').join('href="privacy.html"');
  s = s.split('href="/"').join('href="index.html"');
  s = s.split('href="/css/site.css"').join('href="css/site.css"');
  s = s.split('href="/favicon.ico"').join('href="favicon.ico"');
  s = s.split('href="/favicon.svg"').join('href="favicon.svg"');
  s = s.split('href="/icons/').join('href="icons/');
  s = s.split('src="/icons/').join('src="icons/');
  s = s.split('src="/media/').join('src="media/');
  s = s.split('href="/og-image.png"').join('href="og-image.png"');
  s = s.split('src="/og-image.png"').join('src="og-image.png"');
  s = s.split('>Open the app</a>').join('>Run it</a>');
  s = s.split('>Open the web app</a>').join('>How to run it</a>');

  const note =
    '\n      <div class="pages-note"><strong>Static overview on GitHub Pages.</strong> ' +
    'The live app needs a Node.js server — <a href="index.html#run">run or deploy it yourself</a>. ' +
    'The <a href="android.html">Android APK</a> runs without hosting.</div>';
  if (!s.includes('<main id="main">')) throw new Error(`public/${name}: missing <main id="main">`);
  s = s.replace('<main id="main">', `<main id="main">${note}`);

  const leftovers = [...s.matchAll(/\{\{[A-Z_]+\}\}|(?:href|src)="\/[^"]*"/g)].map((m) => m[0]);
  if (leftovers.length) {
    throw new Error(`public/${name}: unresolved links/tokens: ${leftovers.join(', ')}`);
  }
  return s;
}

await rm(outDir, { recursive: true, force: true });
await mkdir(path.join(outDir, 'css'), { recursive: true });
await mkdir(path.join(outDir, 'icons'), { recursive: true });
await mkdir(path.join(outDir, 'media'), { recursive: true });

// Stylesheet: shared site.css + the small Pages additions.
const siteCss = await readFile(path.join(ROOT, 'public/css/site.css'), 'utf8');
const pagesCss = await readFile(path.join(ROOT, 'site/pages.css'), 'utf8');
await writeFile(path.join(outDir, 'css/site.css'), `${siteCss}\n${pagesCss}`);

// Landing page.
let landing = await readFile(path.join(ROOT, 'site/index.html'), 'utf8');
landing = landing
  .split('https://s-hadowheart.github.io/beforetube')
  .join(siteUrl)
  .split('https://github.com/S-hadowHeart/beforetube')
  .join(repoUrl);
await writeFile(path.join(outDir, 'index.html'), landing);

// Standalone pages, rewritten for static hosting.
for (const name of ['about.html', 'android.html', 'privacy.html']) {
  const source = await readFile(path.join(ROOT, 'public', name), 'utf8');
  await writeFile(path.join(outDir, name), rewritePage(name, source));
}

for (const [from, to] of ASSETS) {
  await copyFile(path.join(ROOT, from), path.join(outDir, to));
}

// GitHub Pages would otherwise run Jekyll over the files.
await writeFile(path.join(outDir, '.nojekyll'), '');

console.log(`Built static Pages site in ${path.relative(ROOT, outDir) || outDir}`);
console.log(`  Site URL: ${siteUrl}`);
console.log(`  Repo URL: ${repoUrl}`);
console.log(`  Files:    index.html, about.html, android.html, privacy.html, ${ASSETS.length} assets`);
