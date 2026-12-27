import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  PUBLIC_DIR,
  SITE_PAGES,
  siteOrigin,
  siteLinks,
  renderTemplate,
  robotsTxt,
  sitemapXml,
  llmsTxt,
  loopbackNavigationRedirect,
} from '../src/site.js';

const ORIGIN = 'https://beforetube.example';
const LINKS = {
  repo: 'https://github.com/example/beforetube',
  releases: 'https://github.com/example/beforetube/releases',
  issues: 'https://github.com/example/beforetube/issues',
};

test('loopbackNavigationRedirect sends HTML navigations from bare loopback IPs to localhost', () => {
  const req = (overrides = {}) => ({
    method: 'GET',
    headers: { host: '127.0.0.1:3001', accept: 'text/html,application/xhtml+xml', ...overrides.headers },
    ...overrides,
  });
  assert.equal(
    loopbackNavigationRedirect(req(), new URL('http://127.0.0.1:3001/about?x=1')),
    'http://localhost:3001/about?x=1',
  );
  assert.equal(
    loopbackNavigationRedirect(
      req({ headers: { host: '[::1]:3001', accept: 'text/html' }, method: 'HEAD' }),
      new URL('http://[::1]:3001/'),
    ),
    'http://localhost:3001/',
  );
  assert.equal(loopbackNavigationRedirect(req({ headers: { host: 'localhost:3001' } }), new URL('http://localhost:3001/')), null);
  assert.equal(
    loopbackNavigationRedirect(req({ headers: { host: '127.0.0.1:3001' } }), new URL('http://127.0.0.1:3001/api/health')),
    null,
  );
  assert.equal(
    loopbackNavigationRedirect(req({ headers: { host: '127.0.0.1:3001', accept: '*/*' } }), new URL('http://127.0.0.1:3001/js/app.js')),
    null,
  );
  assert.equal(loopbackNavigationRedirect(req({ method: 'POST' }), new URL('http://127.0.0.1:3001/')), null);
});

test('robots.txt allows crawling, blocks the API, and points at the sitemap', () => {
  const body = robotsTxt(ORIGIN);
  assert.match(body, /^User-agent: \*/m);
  assert.match(body, /^Allow: \//m);
  assert.match(body, /^Disallow: \/api\/$/m);
  assert.match(body, /^Disallow: \/download\/$/m);
  assert.ok(body.includes(`Sitemap: ${ORIGIN}/sitemap.xml`));
});

test('sitemap.xml lists every public page with absolute URLs', () => {
  const xml = sitemapXml(ORIGIN, '2026-12-26');
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  for (const page of SITE_PAGES) {
    const loc = page.path === '/' ? `${ORIGIN}/` : `${ORIGIN}${page.path}`;
    assert.ok(xml.includes(`<loc>${loc}</loc>`), `missing ${loc}`);
  }
  assert.ok(xml.includes('<lastmod>2026-12-26</lastmod>'));
  assert.equal((xml.match(/<url>/g) || []).length, SITE_PAGES.length);
});

test('llms.txt has the cutoff facts and key links', () => {
  const body = llmsTxt(ORIGIN, LINKS);
  assert.ok(body.includes('2022-11-30'));
  assert.ok(body.includes('fail closed'));
  assert.ok(body.includes(`${ORIGIN}/about`));
  assert.ok(body.includes(`${ORIGIN}/android`));
  assert.ok(body.includes(LINKS.repo));
});

test('renderTemplate fills every token used by the static pages', async () => {
  const pages = ['index.html', 'about.html', 'android.html', 'privacy.html'];
  for (const file of pages) {
    const html = await readFile(path.join(PUBLIC_DIR, file), 'utf8');
    const out = renderTemplate(html, ORIGIN, LINKS);
    assert.ok(out.includes(ORIGIN), `${file} should include the site origin`);
    assert.equal(/\{\{[A-Z_]+\}\}/.test(out), false, `${file} has an unreplaced token`);
  }
});

test('sitemap escapes XML-special characters in the origin', () => {
  const xml = sitemapXml('https://example.test/?a=1&b=2');
  assert.ok(xml.includes('&amp;'));
  assert.equal(xml.includes('?a=1&b=2'), false);
});

test('siteOrigin prefers PUBLIC_URL and otherwise validates the Host header', () => {
  const previous = { PUBLIC_URL: process.env.PUBLIC_URL, SITE_URL: process.env.SITE_URL };
  try {
    delete process.env.SITE_URL;
    process.env.PUBLIC_URL = 'https://beforetube.example/';
    assert.equal(
      siteOrigin({ headers: { host: 'evil.test' }, socket: {} }),
      'https://beforetube.example',
    );
    delete process.env.PUBLIC_URL;
    assert.equal(
      siteOrigin({ headers: { host: '127.0.0.1:3001' }, socket: {} }),
      'http://127.0.0.1:3001',
    );
    assert.equal(
      siteOrigin({
        headers: { host: 'beforetube.example', 'x-forwarded-proto': 'https' },
        socket: { encrypted: false },
      }),
      'https://beforetube.example',
    );
    const poisoned = siteOrigin({
      headers: { host: 'evil.test"><script>', 'x-forwarded-proto': 'https' },
      socket: {},
    });
    assert.equal(poisoned.includes('<'), false);
    assert.match(poisoned, /^https:\/\/127\.0\.0\.1:\d+$/);
  } finally {
    if (previous.PUBLIC_URL === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = previous.PUBLIC_URL;
    if (previous.SITE_URL === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = previous.SITE_URL;
  }
});

test('siteLinks rejects non-http repository URLs', () => {
  const previous = process.env.REPO_URL;
  try {
    process.env.REPO_URL = 'javascript:alert(1)';
    const links = siteLinks();
    assert.match(links.repo, /^https:\/\//);
    delete process.env.REPO_URL;
    assert.match(siteLinks().repo, /^https:\/\//);
  } finally {
    if (previous === undefined) delete process.env.REPO_URL;
    else process.env.REPO_URL = previous;
  }
});
