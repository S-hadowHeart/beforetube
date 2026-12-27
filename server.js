import http from 'node:http';
import path from 'node:path';
import { randomInt, createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import {
  ROOT,
  DATA_DIR,
  CUTOFF_DATE,
  CUTOFF_LABEL,
  CUTOFF_EXPLANATION,
  PUBLIC_CATEGORIES,
  isValidVideoId,
  getHomeData,
  initHome,
  startSearch,
  continueSearch,
  lookupVideo,
  lookupRelated,
  lookupManyVideos,
  flushCache,
} from './src/catalog.js';
import {
  isValidChannelId,
  lookupChannel,
  startChannelSearch,
  continueChannelSearch,
} from './src/channels.js';
import { createStore, StoreError, isVideoId, isChannelId } from './src/store.js';
import {
  PUBLIC_DIR,
  DIST_DIR,
  siteOrigin,
  siteLinks,
  renderTemplate,
  robotsTxt,
  sitemapXml,
  llmsTxt,
  loopbackNavigationRedirect,
} from './src/site.js';

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '127.0.0.1';
const COOKIE_NAME = 'bt_session';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

const store = createStore(path.join(DATA_DIR, 'beforetube.db'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
};

// Pretty URLs for the standalone marketing/legal pages.
const CLEAN_ROUTES = {
  '/about': 'about.html',
  '/android': 'android.html',
  '/privacy': 'privacy.html',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendError(res, status, code, message, extra = {}) {
  sendJson(res, status, { error: { code, message, ...extra } });
}

function blockedResponse(res, lookup) {
  if (lookup.status === 'after_cutoff') {
    return sendError(
      res,
      403,
      'AFTER_CUTOFF',
      `This video was published on ${lookup.meta.date}, on or after the ${CUTOFF_LABEL} cutoff.`,
      { cutoffDate: CUTOFF_DATE, video: lookup.meta },
    );
  }
  if (lookup.status === 'live') {
    return sendError(
      res,
      403,
      'LIVE_NOW',
      'Live broadcasts are not part of the pre-cutoff archive.',
      { cutoffDate: CUTOFF_DATE, video: lookup.meta },
    );
  }
  if (lookup.status === 'unavailable') {
    return sendError(
      res,
      404,
      'UNAVAILABLE',
      'This video is unavailable or its publish date could not be verified.',
    );
  }
  return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
}

function sanitizeHome(data) {
  const allowed = (video) =>
    video && isValidVideoId(video.id) && typeof video.date === 'string' && video.date < CUTOFF_DATE;
  return {
    generatedAt: data.generatedAt,
    cutoffDate: CUTOFF_DATE,
    cutoffLabel: CUTOFF_LABEL,
    categories: (data.categories || []).map((category) => ({
      ...category,
      videos: (category.videos || []).filter(allowed),
    })),
    all: (data.all || []).filter(allowed),
  };
}

// ---------------------------------------------------------------------------
// Auth, cookies, and request helpers
// ---------------------------------------------------------------------------

function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const out = {};
  for (const part of String(header).split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const raw = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

function authToken(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  return typeof token === 'string' && token.length >= 20 ? token : null;
}

function currentUser(req) {
  const token = authToken(req);
  if (!token) return null;
  return store.getUserBySession(token);
}

function sessionCookie(token) {
  // Secure is intentionally omitted for local HTTP (localhost / LAN). If this
  // runs behind HTTPS, set SECURE_COOKIES=1.
  const secure = process.env.SECURE_COOKIES === '1' ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure}`;
}

function clearSessionCookie() {
  const secure = process.env.SECURE_COOKIES === '1' ? '; Secure' : '';
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function requireSameOrigin(req) {
  const origin = req.headers.origin;
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = '';
    }
    if (!originHost || originHost !== req.headers.host) {
      throw new StoreError('BAD_ORIGIN', 403, 'Cross-origin requests are not allowed.');
    }
  }
  if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
    throw new StoreError('BAD_ORIGIN', 403, 'Cross-site requests are not allowed.');
  }
}

async function readJsonBody(req) {
  const contentType = String(req.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'application/json') {
    throw new StoreError(
      'UNSUPPORTED_MEDIA_TYPE',
      415,
      'Send JSON with Content-Type: application/json.',
    );
  }
  const chunks = [];
  let size = 0;
  const limit = 64 * 1024;
  await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        req.resume();
        fail(new StoreError('BODY_TOO_LARGE', 413, 'That request body is too large.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    req.on('error', (err) => fail(err));
    req.on('aborted', () => fail(new StoreError('BAD_REQUEST', 400, 'Request was interrupted.')));
  });
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch {
    throw new StoreError('INVALID_JSON', 400, 'The request body was not valid JSON.');
  }
}

function requireUser(req, res) {
  const user = currentUser(req);
  if (!user) {
    sendError(res, 401, 'AUTH_REQUIRED', 'Sign in to use your saved library.');
    return null;
  }
  return user;
}

function decodeSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function libraryPayload(userId, extra = {}) {
  return { ...extra, library: store.getLibrary(userId) };
}

// ---------------------------------------------------------------------------
// API router
// ---------------------------------------------------------------------------

async function handleApi(req, res, url) {
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const { pathname, searchParams } = url;
  const readOnly = method === 'GET';

  // --- Public read-only archive endpoints ---------------------------------

  if (pathname === '/api/health') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    return sendJson(res, 200, { ok: true, cutoffDate: CUTOFF_DATE });
  }

  if (pathname === '/api/config') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    return sendJson(res, 200, {
      cutoffDate: CUTOFF_DATE,
      cutoffLabel: CUTOFF_LABEL,
      cutoffExplanation: CUTOFF_EXPLANATION,
      categories: PUBLIC_CATEGORIES,
    });
  }

  if (pathname === '/api/home') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    try {
      const data = await getHomeData();
      return sendJson(res, 200, sanitizeHome(data));
    } catch (err) {
      console.error('[api/home]', err.message);
      return sendError(
        res,
        503,
        'HOME_UNAVAILABLE',
        'The archive feed could not be loaded. Please try again in a moment.',
      );
    }
  }

  if (pathname === '/api/random') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    try {
      const data = sanitizeHome(await getHomeData());
      const pool = data.all.length
        ? data.all
        : data.categories.flatMap((category) => category.videos || []);
      if (!pool.length) return sendError(res, 404, 'NOT_FOUND', 'No verified videos are available yet.');
      const video = pool[randomInt(pool.length)];
      return sendJson(res, 200, { video, cutoffDate: CUTOFF_DATE });
    } catch (err) {
      console.error('[api/random]', err.message);
      return sendError(res, 503, 'HOME_UNAVAILABLE', 'The archive feed could not be loaded right now.');
    }
  }

  if (pathname === '/api/search') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    const cursor = searchParams.get('cursor');
    try {
      let result;
      if (cursor) {
        result = await continueSearch(cursor);
        if (!result) {
          return sendError(
            res,
            410,
            'SEARCH_EXPIRED',
            'This search session expired. Start the search again.',
          );
        }
      } else {
        result = await startSearch(
          searchParams.get('q') || '',
          searchParams.get('sort') || 'relevance',
        );
      }
      return sendJson(res, 200, result);
    } catch (err) {
      if (err.code === 'EMPTY_QUERY') {
        return sendError(res, 400, 'EMPTY_QUERY', err.message);
      }
      console.error('[api/search]', err.message);
      return sendError(
        res,
        502,
        'SEARCH_FAILED',
        'YouTube search is not responding right now. Please try again.',
      );
    }
  }

  if (pathname === '/api/search/channels') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    const cursor = searchParams.get('cursor');
    try {
      let result;
      if (cursor) {
        result = await continueChannelSearch(cursor);
        if (!result) {
          return sendError(
            res,
            410,
            'SEARCH_EXPIRED',
            'This channel search expired. Search again to see more channels.',
          );
        }
      } else {
        result = await startChannelSearch(searchParams.get('q') || '');
      }
      return sendJson(res, 200, result);
    } catch (err) {
      if (err.code === 'EMPTY_QUERY') {
        return sendError(res, 400, 'EMPTY_QUERY', err.message);
      }
      console.error('[api/search/channels]', err.message);
      return sendError(
        res,
        502,
        'CHANNEL_SEARCH_FAILED',
        'YouTube channel search is not responding right now. Please try again.',
      );
    }
  }

  if (pathname === '/api/channel' || pathname.startsWith('/api/channel/')) {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    const cursor = searchParams.get('cursor');
    let channelId = searchParams.get('id') || '';
    if (pathname.startsWith('/api/channel/')) {
      channelId = decodeSegment(pathname.slice('/api/channel/'.length)) || '';
    }
    if (channelId && !isValidChannelId(channelId)) {
      return sendError(res, 400, 'INVALID_CHANNEL_ID', 'That channel id is not valid.');
    }
    if (!channelId && !cursor) {
      return sendError(res, 400, 'INVALID_CHANNEL_ID', 'A channel id is required.');
    }
    try {
      const result = await lookupChannel({ channelId: channelId || null, cursor });
      if (!result) {
        return sendError(
          res,
          410,
          'CHANNEL_EXPIRED',
          'This channel archive session expired. Reload the channel.',
        );
      }
      if (result.status === 'invalid') {
        return sendError(res, 400, 'INVALID_CHANNEL_ID', 'That channel id is not valid.');
      }
      return sendJson(res, 200, {
        ...result,
        cutoffDate: CUTOFF_DATE,
        cutoffLabel: CUTOFF_LABEL,
      });
    } catch (err) {
      if (err.code === 'CHANNEL_NOT_FOUND') {
        return sendError(res, 404, 'CHANNEL_NOT_FOUND', 'That channel could not be found on YouTube.');
      }
      console.error('[api/channel]', err.message);
      return sendError(
        res,
        502,
        'CHANNEL_FAILED',
        'Could not load that channel’s verified archive right now. Please try again.',
      );
    }
  }

  if (pathname === '/api/video' || pathname.startsWith('/api/video/')) {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    const id = pathname.startsWith('/api/video/')
      ? decodeSegment(pathname.slice('/api/video/'.length)) || ''
      : searchParams.get('id') || '';
    if (!isValidVideoId(id)) {
      return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
    }
    try {
      const lookup = await lookupVideo(id);
      if (lookup.status !== 'ok') return blockedResponse(res, lookup);
      return sendJson(res, 200, {
        video: lookup.video,
        cutoffDate: CUTOFF_DATE,
        cutoffLabel: CUTOFF_LABEL,
      });
    } catch (err) {
      console.error('[api/video]', err.message);
      return sendError(
        res,
        502,
        'VIDEO_LOOKUP_FAILED',
        'Could not verify that video right now. Please try again.',
      );
    }
  }

  if (pathname === '/api/related') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    const id = searchParams.get('id') || searchParams.get('v') || '';
    if (!isValidVideoId(id)) {
      return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
    }
    try {
      const result = await lookupRelated(id);
      if (result.status !== 'ok') {
        return blockedResponse(res, {
          status: result.status,
          meta: result.meta || undefined,
        });
      }
      return sendJson(res, 200, { videos: result.videos });
    } catch (err) {
      console.error('[api/related]', err.message);
      return sendError(res, 502, 'RELATED_FAILED', 'Could not load related videos right now.');
    }
  }

  if (pathname === '/api/videos') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    const raw = searchParams.get('ids') || '';
    const ids = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 100);
    try {
      const videos = await lookupManyVideos(ids);
      return sendJson(res, 200, { videos, cutoffDate: CUTOFF_DATE });
    } catch (err) {
      console.error('[api/videos]', err.message);
      return sendError(res, 502, 'VIDEO_LOOKUP_FAILED', 'Could not load those videos right now.');
    }
  }

  // --- Auth ----------------------------------------------------------------

  if (pathname === '/api/auth/me') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    return sendJson(res, 200, { user: currentUser(req) });
  }

  if (pathname === '/api/auth/register') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const body = await readJsonBody(req);
    const user = store.register({
      username: body.username,
      password: body.password,
      displayName: body.displayName,
    });
    const session = store.createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(session.token));
    return sendJson(res, 201, libraryPayload(user.id, { user }));
  }

  if (pathname === '/api/auth/login') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const body = await readJsonBody(req);
    const user = store.authenticate({ username: body.username, password: body.password });
    if (!user) {
      return sendError(res, 401, 'INVALID_CREDENTIALS', 'Incorrect username or password.');
    }
    const session = store.createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(session.token));
    return sendJson(res, 200, libraryPayload(user.id, { user }));
  }

  if (pathname === '/api/auth/logout') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const token = authToken(req);
    if (token) store.deleteSession(token);
    res.setHeader('Set-Cookie', clearSessionCookie());
    return sendJson(res, 200, { ok: true });
  }

  // --- Authenticated library ----------------------------------------------

  const authRoutes = [
    '/api/library',
    '/api/library/import',
    '/api/playlists',
    '/api/likes',
    '/api/history',
    '/api/subscriptions',
  ];
  const isLibraryRoute =
    authRoutes.includes(pathname) ||
    pathname.startsWith('/api/playlists/') ||
    pathname.startsWith('/api/subscriptions/');
  if (!isLibraryRoute) {
    return sendError(res, 404, 'NOT_FOUND', 'Unknown API route.');
  }

  const user = requireUser(req, res);
  if (!user) return undefined;

  if (pathname === '/api/library') {
    if (!readOnly) return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported.');
    return sendJson(res, 200, { library: store.getLibrary(user.id) });
  }

  if (pathname === '/api/library/import') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const body = await readJsonBody(req);
    return sendJson(res, 200, { library: store.importGuest(user.id, body) });
  }

  if (pathname === '/api/playlists') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const body = await readJsonBody(req);
    store.createPlaylist(user.id, body.name);
    return sendJson(res, 201, libraryPayload(user.id));
  }

  const playlistOrderMatch = /^\/api\/playlists\/([^/]+)\/order$/.exec(pathname);
  if (playlistOrderMatch) {
    if (method !== 'PUT') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use PUT.');
    requireSameOrigin(req);
    const pid = decodeSegment(playlistOrderMatch[1]);
    if (!pid) return sendError(res, 400, 'INVALID_PLAYLIST_ID', 'That playlist id is not valid.');
    const body = await readJsonBody(req);
    store.reorderPlaylist(user.id, pid, body.videoIds);
    return sendJson(res, 200, libraryPayload(user.id));
  }

  const playlistItemsMatch = /^\/api\/playlists\/([^/]+)\/items$/.exec(pathname);
  if (playlistItemsMatch) {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const pid = decodeSegment(playlistItemsMatch[1]);
    if (!pid) return sendError(res, 400, 'INVALID_PLAYLIST_ID', 'That playlist id is not valid.');
    const body = await readJsonBody(req);
    if (!isVideoId(body.videoId)) {
      return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
    }
    store.addPlaylistItem(user.id, pid, body.videoId);
    return sendJson(res, 200, libraryPayload(user.id));
  }

  const playlistItemMatch = /^\/api\/playlists\/([^/]+)\/items\/([^/]+)$/.exec(pathname);
  if (playlistItemMatch) {
    if (method !== 'DELETE') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use DELETE.');
    requireSameOrigin(req);
    const pid = decodeSegment(playlistItemMatch[1]);
    const videoId = decodeSegment(playlistItemMatch[2]);
    if (!pid) return sendError(res, 400, 'INVALID_PLAYLIST_ID', 'That playlist id is not valid.');
    if (!isVideoId(videoId)) {
      return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
    }
    store.removePlaylistItem(user.id, pid, videoId);
    return sendJson(res, 200, libraryPayload(user.id));
  }

  const playlistMatch = /^\/api\/playlists\/([^/]+)$/.exec(pathname);
  if (playlistMatch) {
    const pid = decodeSegment(playlistMatch[1]);
    if (!pid) return sendError(res, 400, 'INVALID_PLAYLIST_ID', 'That playlist id is not valid.');
    if (method === 'PATCH') {
      requireSameOrigin(req);
      const body = await readJsonBody(req);
      store.renamePlaylist(user.id, pid, body.name);
      return sendJson(res, 200, libraryPayload(user.id));
    }
    if (method === 'DELETE') {
      requireSameOrigin(req);
      store.deletePlaylist(user.id, pid);
      return sendJson(res, 200, libraryPayload(user.id));
    }
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use PATCH or DELETE.');
  }

  if (pathname === '/api/likes') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const body = await readJsonBody(req);
    if (!isVideoId(body.videoId)) {
      return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
    }
    store.setLike(user.id, body.videoId, Boolean(body.liked));
    return sendJson(res, 200, libraryPayload(user.id));
  }

  if (pathname === '/api/history') {
    requireSameOrigin(req);
    if (method === 'POST') {
      const body = await readJsonBody(req);
      if (!isVideoId(body.videoId)) {
        return sendError(res, 400, 'INVALID_VIDEO_ID', 'That video id is not valid.');
      }
      store.recordHistory(user.id, {
        videoId: body.videoId,
        position: body.position === undefined ? null : body.position,
        duration: body.duration === undefined ? null : body.duration,
      });
      return sendJson(res, 200, libraryPayload(user.id));
    }
    if (method === 'DELETE') {
      store.clearHistory(user.id);
      return sendJson(res, 200, libraryPayload(user.id));
    }
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST or DELETE.');
  }

  if (pathname === '/api/subscriptions') {
    if (method !== 'POST') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST.');
    requireSameOrigin(req);
    const body = await readJsonBody(req);
    if (!isChannelId(body.channelId)) {
      return sendError(res, 400, 'INVALID_CHANNEL_ID', 'That channel id is not valid.');
    }
    store.addSubscription(user.id, {
      channelId: body.channelId,
      title: body.title,
      avatarUrl: body.avatarUrl,
    });
    return sendJson(res, 200, libraryPayload(user.id));
  }

  const subMatch = /^\/api\/subscriptions\/([^/]+)$/.exec(pathname);
  if (subMatch) {
    if (method !== 'DELETE') return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use DELETE.');
    requireSameOrigin(req);
    const channelId = decodeSegment(subMatch[1]);
    if (!channelId || !isChannelId(channelId)) {
      return sendError(res, 400, 'INVALID_CHANNEL_ID', 'That channel id is not valid.');
    }
    store.removeSubscription(user.id, channelId);
    return sendJson(res, 200, libraryPayload(user.id));
  }

  return sendError(res, 404, 'NOT_FOUND', 'Unknown API route.');
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

function sendText(req, res, status, contentType, body, extraHeaders = {}) {
  const buffer = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(req.method === 'HEAD' ? undefined : buffer);
}

async function serveDownload(req, res, pathname) {
  const filePath = path.join(DIST_DIR, 'beforetube-android.apk');
  if (pathname === '/download/beforetube-android.apk.sha256') {
    try {
      const body = await readFile(filePath);
      const digest = createHash('sha256').update(body).digest('hex');
      return sendText(req, res, 200, MIME['.txt'], `${digest}  BeforeTube-Android.apk\n`);
    } catch {
      return sendText(req, res, 404, MIME['.txt'], 'No local APK build is available.\n');
    }
  }
  try {
    const info = await stat(filePath);
    const body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME['.apk'],
      'Content-Length': body.length,
      'Content-Disposition': 'attachment; filename="BeforeTube-Android.apk"',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...(info.mtimeMs ? { 'Last-Modified': new Date(info.mtimeMs).toUTCString() } : {}),
    });
    return res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    // No local build in dist/ — send people to the release page.
    const links = siteLinks();
    res.writeHead(302, {
      Location: `${links.releases}/latest`,
      'Cache-Control': 'no-store',
    });
    return res.end();
  }
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Method not allowed');
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Bad request');
  }
  if (decoded.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Bad request');
  }

  const origin = siteOrigin(req);

  // Dynamic, host-aware crawl + discovery files.
  if (decoded === '/robots.txt') {
    return sendText(req, res, 200, MIME['.txt'], robotsTxt(origin));
  }
  if (decoded === '/sitemap.xml') {
    return sendText(req, res, 200, MIME['.xml'], sitemapXml(origin));
  }
  if (decoded === '/llms.txt') {
    return sendText(req, res, 200, MIME['.txt'], llmsTxt(origin));
  }
  if (decoded === '/download/beforetube-android.apk' || decoded === '/download/beforetube-android.apk.sha256') {
    return serveDownload(req, res, decoded);
  }

  // Canonicalize clean page URLs and the root document.
  if (decoded === '/index.html') {
    res.writeHead(301, { Location: '/' });
    return res.end();
  }
  if (decoded.length > 1 && decoded.endsWith('/')) {
    const stripped = decoded.replace(/\/+$/, '');
    if (CLEAN_ROUTES[stripped]) {
      res.writeHead(301, { Location: `${stripped}${new URL(req.url, origin).search}` });
      return res.end();
    }
  }

  let relative;
  if (CLEAN_ROUTES[decoded]) relative = CLEAN_ROUTES[decoded];
  else relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');

  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  let filePath = resolved;
  let info;
  try {
    info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      info = await stat(filePath);
    }
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  let body;
  try {
    body = await readFile(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };

  if (ext === '.html') {
    // Fill in site/repository URLs so one build works on any host.
    body = Buffer.from(renderTemplate(body.toString('utf8'), origin), 'utf8');
  }
  if (relative === 'sw.js') {
    headers['Service-Worker-Allowed'] = '/';
  }
  headers['Content-Length'] = body.length;

  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return sendError(res, 400, 'BAD_REQUEST', 'Malformed request URL.');
  }

  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    const redirect = loopbackNavigationRedirect(req, url);
    if (redirect) {
      res.writeHead(302, { Location: redirect, 'Cache-Control': 'no-store' });
      return res.end();
    }
    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    if (err instanceof StoreError) {
      if (!res.headersSent) return sendError(res, err.status, err.code, err.message);
      return res.end();
    }
    console.error('[server]', err);
    if (!res.headersSent) sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on the server.');
    else res.end();
  }
});

async function shutdown(signal) {
  console.log(`\n${signal} received, saving cache and shutting down...`);
  server.close();
  try {
    await flushCache();
  } catch {
    // Ignore flush issues on exit.
  }
  try {
    store.close();
  } catch {
    // Ignore close issues on exit.
  }
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Try: PORT=${PORT + 1} npm start`);
  } else {
    console.error('Server error:', err.message);
  }
  process.exit(1);
});

await initHome();
const displayHost =
  HOST === '0.0.0.0' || HOST === '::' || HOST === '127.0.0.1' || HOST === '::1' ? 'localhost' : HOST;
server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  BeforeTube V2 — YouTube, before November 30, 2022');
  console.log(`  Local:   http://${displayHost}:${PORT}`);
  console.log('  Cutoff:  everything published on or after 2022-11-30 is blocked');
  console.log(`  Accounts + library: local SQLite (${path.join(DATA_DIR, 'beforetube.db')})`);
  console.log('  Stop:    Ctrl+C');
  console.log('');
});
