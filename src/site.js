// Site-wide URL configuration and generated crawl files (robots, sitemap, llms).
// Everything is derived from env vars so one build works on any host:
//   PUBLIC_URL  public origin, e.g. https://beforetube.example (falls back to Host)
//   REPO_URL    source repository, e.g. https://github.com/you/beforetube
//   SITE_NAME   brand name shown in machine-readable files (default BeforeTube)

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const DIST_DIR = path.join(ROOT, 'dist');

const DEFAULT_REPO_URL = 'https://github.com/S-hadowHeart/beforetube';

export const SITE_PAGES = [
  {
    path: '/',
    title: 'BeforeTube — YouTube, frozen before Nov 30, 2022',
    description:
      'An open-source YouTube-style archive that only shows videos published before November 30, 2022. Every video is date-verified.',
    changefreq: 'weekly',
    priority: '1.0',
  },
  {
    path: '/about',
    title: 'About BeforeTube — a YouTube archive frozen before Nov 30, 2022',
    description:
      'How BeforeTube enforces its November 30, 2022 publish-date cutoff, what the project includes, and how to install or self-host it.',
    changefreq: 'monthly',
    priority: '0.9',
  },
  {
    path: '/android',
    title: 'BeforeTube for Android — self-contained APK and PWA install',
    description:
      'Install BeforeTube on Android: use the installable web app or download the self-contained APK that bundles its own Node.js server.',
    changefreq: 'weekly',
    priority: '0.8',
  },
  {
    path: '/privacy',
    title: 'BeforeTube privacy policy — no tracking, local accounts',
    description:
      'BeforeTube has no analytics, no ads, and no third-party tracking. Accounts and libraries stay on the machine or phone running the app.',
    changefreq: 'yearly',
    priority: '0.3',
  },
];

export function siteName() {
  return 'BeforeTube';
}

function validHttpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function siteOrigin(req) {
  const configured = validHttpUrl(process.env.PUBLIC_URL || process.env.SITE_URL || '');
  if (configured) return configured;

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = forwardedProto === 'https' ? 'https' : req.socket?.encrypted ? 'https' : 'http';

  const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  const host = /^[a-z0-9.\-:[\]]+$/i.test(forwardedHost) ? forwardedHost : `127.0.0.1:${process.env.PORT || 3001}`;
  return `${proto}://${host}`;
}

// YouTube's embedded player rejects pages whose origin is a bare loopback IP
// (http://127.0.0.1:3001), so send browser navigations to localhost instead.
// localhost resolves to the same loopback server and is accepted as an embed
// origin. API, asset, and download requests are left untouched.
export function loopbackNavigationRedirect(req, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/download/')) return null;
  if (!String(req.headers.accept || '').includes('text/html')) return null;
  const match = /^(?:127\.0\.0\.1|\[::1\])(:\d+)?$/i.exec(String(req.headers.host || '').trim());
  if (!match) return null;
  return `http://localhost${match[1] || ''}${url.pathname}${url.search}`;
}

export function siteLinks() {
  const repo = validHttpUrl(process.env.REPO_URL || '') || DEFAULT_REPO_URL;
  return {
    repo,
    releases: `${repo}/releases`,
    issues: `${repo}/issues`,
  };
}

export function renderTemplate(html, origin, links = siteLinks()) {
  return String(html)
    .replaceAll('{{SITE_URL}}', origin)
    .replaceAll('{{REPO_URL}}', links.repo)
    .replaceAll('{{RELEASES_URL}}', links.releases)
    .replaceAll('{{ISSUES_URL}}', links.issues);
}

export function robotsTxt(origin) {
  return [
    '# BeforeTube — only crawl the public pages, never the API.',
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /download/',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ].join('\n');
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function sitemapXml(origin, lastmod = new Date().toISOString().slice(0, 10)) {
  const urls = SITE_PAGES.map((page) => {
    const loc = page.path === '/' ? `${origin}/` : `${origin}${page.path}`;
    return [
      '  <url>',
      `    <loc>${escapeXml(loc)}</loc>`,
      `    <lastmod>${escapeXml(lastmod)}</lastmod>`,
      `    <changefreq>${page.changefreq}</changefreq>`,
      `    <priority>${page.priority}</priority>`,
      '  </url>',
    ].join('\n');
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function llmsTxt(origin, links = siteLinks()) {
  return [
    '# BeforeTube',
    '',
    '> BeforeTube is an open-source, YouTube-style archive with one hard rule: it only displays or plays videos verified as published strictly before November 30, 2022 (cutoff date 2022-11-30). Anything published on or after that date, live, unavailable, or undated is blocked.',
    '',
    'BeforeTube does not host or download videos. Playback uses YouTube\'s official IFrame embed. Titles, descriptions, view counts, and channel art are fetched live from YouTube. BeforeTube is not affiliated with or endorsed by YouTube or Google.',
    '',
    '## Key pages',
    '',
    `- [Open the app](${origin}/#/): search, home feed, channels, playlists, and the persistent player`,
    `- [About](${origin}/about): how the cutoff works, install options, self-hosting, FAQ`,
    `- [Android](${origin}/android): installable PWA plus self-contained Android APK`,
    `- [Privacy](${origin}/privacy): no analytics, local accounts, explains data handling`,
    `- [Source code](${links.repo}): MIT-licensed Node.js server and vanilla JS client`,
    '',
    '## How the cutoff is enforced',
    '',
    '- The server reads each video\'s real publish date from YouTube metadata and compares the calendar date against the fixed cutoff 2022-11-30.',
    '- November 29, 2022 and earlier pass; November 30, 2022 and later fail; missing dates, unavailable videos, and live broadcasts fail closed.',
    '- The same check protects /api/home, /api/search, /api/video/:id, /api/related, /api/channel/:id, /api/videos, and every saved library item.',
    '- Channel pages walk uploads oldest first and stop at the first verified post-cutoff or live upload.',
    '',
    '## Running it yourself',
    '',
    '- Requirements: Node.js 22.13 or newer (built-in node:sqlite), no npm dependencies.',
    '- Local: `npm start` serves http://localhost:3001 (browser navigation from 127.0.0.1 is redirected to localhost so YouTube embeds work).',
    '- Tests: `npm test` runs the offline suite.',
    '- Hosting: the repository includes a Dockerfile and docs/DEPLOYMENT.md for HTTPS deployments.',
    '- Android: the APK bundles its own Node.js runtime and server, so it needs no hosting.',
    '',
  ].join('\n');
}
