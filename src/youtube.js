// Low-level YouTube client. It talks to YouTube's public web endpoints
// (the same ones youtube.com uses) so the app works without an API key.
//
// All requests go through node:https with `agent: false` (a fresh connection
// per request). Node's fetch/undici keep-alive pool gets stalled or answered
// with HTTP 403 "Sorry..." pages by YouTube after a handful of reused
// requests, while fresh connections are fast and reliable.

import https from 'node:https';

const FALLBACK_CONFIG = {
  key: 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8',
  clientVersion: '2.20261222.00.00',
  visitorData: null,
};

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const SORT_PARAMS = {
  relevance: 'CAASAhAB',
  views: 'CAMSAhAB',
  rating: 'CAESAhAB',
};

// ---------------------------------------------------------------------------
// Tiny HTTPS helper (no keep-alive)
// ---------------------------------------------------------------------------

/**
 * Perform one HTTPS request on a fresh connection. Resolves with
 * `{ status, ok, text }`; rejects on network errors or timeout.
 */
function request(url, { method = 'GET', headers = {}, body = null, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch (err) {
      reject(err);
      return;
    }
    if (target.protocol !== 'https:') {
      reject(new Error(`Unsupported protocol: ${target.protocol}`));
      return;
    }

    const payload =
      body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const finalHeaders = { ...headers };
    if (payload) finalHeaders['Content-Length'] = payload.length;

    let settled = false;
    let timer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };

    let req;
    try {
      req = https.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || 443,
          path: `${target.pathname}${target.search}`,
          method,
          headers: finalHeaders,
          agent: false,
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const status = res.statusCode || 0;
            finish(resolve, {
              status,
              ok: status >= 200 && status < 300,
              text: Buffer.concat(chunks).toString('utf8'),
            });
          });
          res.on('error', (err) => finish(reject, err));
          res.on('aborted', () => finish(reject, new Error('YouTube response was aborted')));
        },
      );
    } catch (err) {
      finish(reject, err);
      return;
    }

    timer = setTimeout(() => {
      const err = new Error(`Request timed out after ${timeout}ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
      finish(reject, err);
    }, timeout);
    timer.unref?.();

    req.on('error', (err) => finish(reject, err));
    req.end(payload || undefined);
  });
}

// ---------------------------------------------------------------------------
// Public web client config
// ---------------------------------------------------------------------------

let config = null;
let configPromise = null;
let configLoadedAt = 0;
const CONFIG_TTL_MS = 6 * 60 * 60 * 1000;

async function loadConfig(force = false) {
  if (!force && config && Date.now() - configLoadedAt < CONFIG_TTL_MS) return config;
  if (!force && configPromise) return configPromise;

  configPromise = (async () => {
    try {
      const res = await request('https://www.youtube.com/', {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
          Accept: 'text/html,application/xhtml+xml',
        },
        timeout: 12000,
      });
      if (!res.ok) throw new Error(`homepage ${res.status}`);
      const html = res.text;
      const key = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || FALLBACK_CONFIG.key;
      const clientVersion =
        html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] ||
        FALLBACK_CONFIG.clientVersion;
      const visitorData = html.match(/"VISITOR_DATA":"([^"]+)"/)?.[1] || null;
      config = { key, clientVersion, visitorData };
    } catch {
      if (!config) config = { ...FALLBACK_CONFIG };
    }
    configLoadedAt = Date.now();
    return config;
  })();

  try {
    return await configPromise;
  } finally {
    configPromise = null;
  }
}

function clientContext(cfg) {
  const client = {
    clientName: 'WEB',
    clientVersion: cfg.clientVersion,
    hl: 'en',
    gl: 'US',
  };
  if (cfg.visitorData) client.visitorData = cfg.visitorData;
  return client;
}

async function innertube(endpoint, body, { retry = true, timeout = 15000 } = {}) {
  const cfg = await loadConfig();
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': USER_AGENT,
    'Accept-Language': 'en-US,en;q=0.9',
    Origin: 'https://www.youtube.com',
    'X-Youtube-Client-Name': '1',
    'X-Youtube-Client-Version': cfg.clientVersion,
  };

  const payload = {
    context: { client: clientContext(cfg), user: { lockedSafetyMode: false }, request: { useSsl: true } },
    ...body,
  };

  let res;
  try {
    res = await request(
      `https://www.youtube.com/youtubei/v1/${endpoint}?key=${encodeURIComponent(cfg.key)}&prettyPrint=false`,
      { method: 'POST', headers, body: payload, timeout },
    );
  } catch (err) {
    if (retry) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return innertube(endpoint, body, { retry: false, timeout });
    }
    throw new Error(`YouTube ${endpoint} request failed: ${err.message}`);
  }

  if (!res.ok) {
    // 400/401 usually mean the public web key or client version rotated;
    // reload the config and retry once. Other statuses (notably 403 bot
    // mitigation on the search endpoint) are surfaced to the caller.
    if (retry && [400, 401].includes(res.status)) {
      await loadConfig(true);
      return innertube(endpoint, body, { retry: false, timeout });
    }
    const err = new Error(`YouTube ${endpoint} returned HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  try {
    return JSON.parse(res.text);
  } catch {
    throw new Error(`YouTube ${endpoint} returned invalid JSON`);
  }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

function parseSearchResponse(data) {
  const items = [];
  const seen = new Set();
  let token = null;

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }

    if (node.videoRenderer) {
      const v = node.videoRenderer;
      const id = v.videoId;
      if (id && !seen.has(id)) {
        seen.add(id);
        const title = v.title?.runs?.map((r) => r.text).join('') || v.title?.simpleText || '';
        const liveNow = (v.badges || []).some(
          (b) => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW',
        );
        items.push({
          id,
          title,
          relative: v.publishedTimeText?.simpleText || null,
          liveNow,
          upcoming: Boolean(v.upcomingEventData),
        });
      }
    }

    if (node.continuationItemRenderer) {
      const c = node.continuationItemRenderer;
      const next =
        c.continuationEndpoint?.continuationCommand?.token ||
        c.button?.buttonRenderer?.command?.continuationCommand?.token;
      if (next) token = next;
    }

    for (const key of Object.keys(node)) visit(node[key]);
  };

  visit(data);
  return { items, token };
}

const htmlSearchCache = new Map();
const HTML_SEARCH_TTL_MS = 3 * 60 * 1000;
const HTML_SEARCH_MAX_ENTRIES = 120;

async function fetchHtmlSearchOnce(query, params) {
  const url = new URL('https://www.youtube.com/results');
  url.searchParams.set('search_query', query);
  if (params) url.searchParams.set('sp', params);
  url.searchParams.set('hl', 'en');
  url.searchParams.set('gl', 'US');

  const res = await request(url.href, {
    headers: {
      'User-Agent': USER_AGENT,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: 'text/html,application/xhtml+xml',
    },
    timeout: 10000,
  });
  if (!res.ok) {
    const err = new Error(`YouTube HTML search returned HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const match =
    res.text.match(/(?:var ytInitialData|window\["ytInitialData"\])\s*=\s*(\{.+?\});\s*<\/script>/s) ||
    res.text.match(/ytInitialData"?\s*[:=]\s*(\{.+?\});/s);
  if (!match) throw new Error('YouTube HTML search did not include result data');

  const data = JSON.parse(match[1]);
  const parsed = parseSearchResponse(data);
  // Continuations from the HTML payload only work through InnerTube.
  return parsed.items;
}

/**
 * Fallback search: load the regular YouTube results page and read the
 * `ytInitialData` JSON embedded in it. Used when InnerTube search is rejected
 * (HTTP 403 bot mitigation) or fails. Only the first page is available here.
 */
async function searchYouTubeHtml(query, params) {
  const cacheKey = `${params}|${query.trim().toLowerCase()}`;
  const cached = htmlSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < HTML_SEARCH_TTL_MS) {
    return { items: cached.items.slice(), token: null };
  }
  if (cached) htmlSearchCache.delete(cacheKey);

  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const items = await fetchHtmlSearchOnce(query, params);
      htmlSearchCache.set(cacheKey, { at: Date.now(), items });
      while (htmlSearchCache.size > HTML_SEARCH_MAX_ENTRIES) {
        htmlSearchCache.delete(htmlSearchCache.keys().next().value);
      }
      return { items: items.slice(), token: null };
    } catch (err) {
      lastError = err;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw lastError || new Error('YouTube HTML search failed');
}

let searchPostBlockedUntil = 0;
let searchProbe = null;
const SEARCH_BLOCK_BACKOFF_MS = 10 * 60 * 1000;

/**
 * Search YouTube. `params` selects sort order + video-only filter;
 * `continuation` fetches the next page.
 *
 * InnerTube search is preferred (it paginates). If YouTube rejects it
 * (typically HTTP 403 bot mitigation), we switch to the HTML results page
 * for a while and only probe InnerTube again once the backoff expires.
 */
export async function searchYouTube(query, { params = SORT_PARAMS.relevance, continuation = null } = {}) {
  if (continuation) {
    const data = await innertube('search', { continuation });
    return parseSearchResponse(data);
  }

  // If another request is currently probing InnerTube, wait for its verdict
  // so we don't pile more rejected POSTs onto the same block.
  if (searchProbe) {
    try {
      await searchProbe;
    } catch {
      // The probe's caller handles its own fallback.
    }
  }
  if (searchPostBlockedUntil > Date.now()) {
    return searchYouTubeHtml(query, params);
  }

  const probe = (async () => {
    try {
      // Bound the probe so a blocked/slow InnerTube doesn't stall the search.
      return await innertube('search', { query, params }, { timeout: 7000 });
    } catch (err) {
      // 403 is YouTube's bot mitigation on search; anything else is treated
      // as a degraded path too, just with a shorter backoff.
      searchPostBlockedUntil =
        Date.now() + (err.status === 403 ? SEARCH_BLOCK_BACKOFF_MS : 2 * 60 * 1000);
      throw err;
    }
  })();
  searchProbe = probe;

  try {
    const data = await probe;
    return parseSearchResponse(data);
  } catch {
    // Blocked or failed: try the HTML results page before giving up.
    return searchYouTubeHtml(query, params);
  } finally {
    if (searchProbe === probe) searchProbe = null;
  }
}

// ---------------------------------------------------------------------------
// Video metadata
// ---------------------------------------------------------------------------

function decodeJsonString(raw) {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
}

function extractPlayerMeta(videoId, data) {
  const details = data?.videoDetails;
  const micro = data?.microformat?.playerMicroformatRenderer;
  const publishDate = micro?.publishDate || micro?.uploadDate || null;
  if (!details || !publishDate || !/^\d{4}-\d{2}-\d{2}/.test(publishDate)) return null;

  return {
    id: videoId,
    title: details.title || micro?.title?.simpleText || '',
    author: details.author || micro?.ownerChannelName || '',
    channelId: details.channelId || micro?.externalChannelId || '',
    views: Number(details.viewCount) || 0,
    lengthSeconds: Number(details.lengthSeconds) || 0,
    publishDate,
    date: publishDate.slice(0, 10),
    description: details.shortDescription || '',
    keywords: Array.isArray(details.keywords) ? details.keywords.slice(0, 25) : [],
    category: micro?.category || '',
    liveNow: micro?.liveBroadcastDetails?.isLiveNow === true,
    isLiveContent: details.isLiveContent === true || Boolean(micro?.liveBroadcastDetails),
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchWatchPageMeta(videoId) {
  const res = await request(
    `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en&gl=US&has_verified=1`,
    {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml',
      },
      timeout: 15000,
    },
  );
  if (!res.ok) return null;
  const html = res.text;

  const publishDate =
    html.match(/"publishDate":"(\d{4}-\d{2}-\d{2}T[^"]+)"/)?.[1] ||
    html.match(/"uploadDate":"(\d{4}-\d{2}-\d{2}T[^"]+)"/)?.[1] ||
    html.match(/itemprop="datePublished"\s+content="([^"]+)"/)?.[1] ||
    null;
  if (!publishDate || !/^\d{4}-\d{2}-\d{2}/.test(publishDate)) return null;

  const title =
    decodeJsonString(html.match(/"videoDetails":\{[^}]*?"title":"((?:[^"\\]|\\.)*)"/)?.[1] || '') ||
    html.match(/<meta\s+itemprop="name"\s+content="([^"]*)"/)?.[1] ||
    '';
  const author =
    decodeJsonString(html.match(/"author":"((?:[^"\\]|\\.)*)"/)?.[1] || '') ||
    html.match(/<link\s+itemprop="name"\s+content="([^"]*)"/)?.[1] ||
    '';
  const views = Number(html.match(/"viewCount":"(\d+)"/)?.[1] || 0);
  const lengthSeconds = Number(html.match(/"lengthSeconds":"(\d+)"/)?.[1] || 0);
  const description =
    decodeJsonString(html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/)?.[1] || '') || '';
  const channelId = html.match(/"channelId":"(UC[\w-]+)"/)?.[1] || '';
  const liveNow = /"liveBroadcastDetails":\{[^}]*"isLiveNow":true/.test(html);

  return {
    id: videoId,
    title,
    author,
    channelId,
    views,
    lengthSeconds,
    publishDate,
    date: publishDate.slice(0, 10),
    description,
    keywords: [],
    category: '',
    liveNow,
    isLiveContent: liveNow || /"isLiveContent":true/.test(html),
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Fetch full metadata for one video. Returns null when the video is
 * unavailable or its publish date cannot be verified.
 */
export async function fetchVideoMeta(videoId) {
  let playerData = null;
  try {
    playerData = await innertube('player', {
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
    });
  } catch {
    playerData = null;
  }

  let meta = playerData ? extractPlayerMeta(videoId, playerData) : null;
  if (!meta) {
    try {
      meta = await fetchWatchPageMeta(videoId);
    } catch {
      meta = null;
    }
  }
  return meta;
}

// ---------------------------------------------------------------------------
// Related videos (from the watch-next endpoint)
// ---------------------------------------------------------------------------

export async function fetchRelatedIds(videoId) {
  try {
    const data = await innertube('next', { videoId });
    const ids = [];
    const seen = new Set([videoId]);

    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const child of node) visit(child);
        return;
      }
      if (node.lockupViewModel) {
        const l = node.lockupViewModel;
        if (l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && l.contentId && !seen.has(l.contentId)) {
          seen.add(l.contentId);
          ids.push(l.contentId);
        }
      }
      if (node.compactVideoRenderer?.videoId && !seen.has(node.compactVideoRenderer.videoId)) {
        seen.add(node.compactVideoRenderer.videoId);
        ids.push(node.compactVideoRenderer.videoId);
      }
      for (const key of Object.keys(node)) visit(node[key]);
    };
    visit(data);
    return ids;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Channels (profile, archive listing, and channel search)
// ---------------------------------------------------------------------------

export const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
export function isValidChannelId(id) {
  return typeof id === 'string' && CHANNEL_ID_RE.test(id);
}

const CHANNEL_VIDEOS_PARAMS = 'EgZ2aWRlb3PyBgQKAjoA';
const CHANNEL_SEARCH_PARAMS = 'EgIQAg%3D%3D';

function walkJson(node, fn) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walkJson(child, fn);
    return;
  }
  fn(node);
  for (const key of Object.keys(node)) walkJson(node[key], fn);
}

function textOf(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if (typeof value.simpleText === 'string') return value.simpleText;
  if (typeof value.content === 'string') return value.content;
  if (Array.isArray(value.runs)) return value.runs.map((r) => r?.text || '').join('');
  return '';
}

function normalizeImageUrl(raw) {
  if (typeof raw !== 'string') return '';
  let url = raw.trim();
  if (!url) return '';
  if (url.startsWith('//')) url = `https:${url}`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (!/(^|\.)(ytimg\.com|googleusercontent\.com|ggpht\.com|youtube\.com)$/i.test(parsed.hostname)) {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

function imageSources(node) {
  const out = [];
  walkJson(node, (obj) => {
    if (typeof obj.url === 'string') out.push(obj.url);
  });
  return out;
}

function pickImage(node, { prefer = 'largest' } = {}) {
  const urls = imageSources(node).map(normalizeImageUrl).filter(Boolean);
  if (!urls.length) return '';
  return prefer === 'largest' ? urls[urls.length - 1] : urls[0];
}

function metadataRowsText(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const row of rows) {
    const parts = Array.isArray(row?.metadataParts) ? row.metadataParts : [];
    for (const part of parts) {
      if (part?.text?.content) out.push(String(part.text.content));
      else {
        const t = textOf(part?.text);
        if (t) out.push(t);
      }
    }
  }
  return out;
}

function extractContinuationToken(node) {
  let token = null;
  walkJson(node, (obj) => {
    if (obj.continuationCommand?.token) token = obj.continuationCommand.token;
    if (obj.continuationItemRenderer) {
      const c = obj.continuationItemRenderer;
      const next =
        c.continuationEndpoint?.continuationCommand?.token ||
        c.button?.buttonRenderer?.command?.continuationCommand?.token ||
        c.button?.buttonRenderer?.navigationEndpoint?.continuationCommand?.token;
      if (next) token = next;
    }
  });
  return token;
}

/**
 * Only follow real list-pagination tokens (`continuationItemRenderer`).
 * Search responses also carry continuation tokens on filter chips and the
 * header; those reload a different filtered view, so they must never be
 * mistaken for "next page".
 */
function extractPaginationToken(node) {
  let token = null;
  walkJson(node, (obj) => {
    const c = obj.continuationItemRenderer;
    if (!c) return;
    const next =
      c.continuationEndpoint?.continuationCommand?.token ||
      c.button?.buttonRenderer?.command?.continuationCommand?.token ||
      c.button?.buttonRenderer?.navigationEndpoint?.continuationCommand?.token;
    if (next) token = next;
  });
  return token;
}

export function parseChannelProfile(data) {
  const cmr = data?.metadata?.channelMetadataRenderer;
  const header = data?.header?.pageHeaderRenderer;
  const vm = header?.content?.pageHeaderViewModel;
  if (!cmr && !vm) return null;
  const id = String(cmr?.externalId || '').trim();
  if (!isValidChannelId(id)) return null;

  const title = textOf(vm?.title) || String(cmr?.title || '').trim();
  if (!title) return null;

  const metaRows = vm?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const metaTexts = metadataRowsText(metaRows);
  const handle = metaTexts.find((t) => /^@[\w.-]+$/.test(t)) || '';
  const subscribersText = metaTexts.find((t) => /subscriber/i.test(t)) || '';
  const videoCountText = metaTexts.find((t) => /video/i.test(t)) || '';
  const description = String(
    cmr?.description || textOf(vm?.description?.descriptionPreviewViewModel?.description) || '',
  ).trim();

  let avatarUrl = pickImage(vm?.image, { prefer: 'largest' });
  if (!avatarUrl) avatarUrl = pickImage(cmr?.avatar, { prefer: 'largest' });
  let bannerUrl = pickImage(vm?.banner, { prefer: 'largest' });

  let canonicalUrl = '';
  const vanity = String(cmr?.vanityChannelUrl || '');
  if (/^https?:\/\/(www\.)?youtube\.com\//i.test(vanity)) canonicalUrl = vanity.replace(/^http:/, 'https:');
  else if (handle) canonicalUrl = `https://www.youtube.com/${handle}`;
  else canonicalUrl = `https://www.youtube.com/channel/${id}`;

  return {
    id,
    title,
    handle,
    subscribersText,
    videoCountText,
    description,
    avatarUrl,
    bannerUrl,
    url: canonicalUrl,
  };
}

export function parseChannelVideoItems(data) {
  const items = [];
  const seen = new Set();
  walkJson(data, (node) => {
    const lockup = node.lockupViewModel;
    if (lockup && lockup.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
      const id = String(lockup.contentId || '');
      if (!/^[A-Za-z0-9_-]{11}$/.test(id) || seen.has(id)) return;
      seen.add(id);
      const meta = lockup.metadata?.lockupMetadataViewModel;
      const title = textOf(meta?.title);
      const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
      const parts = metadataRowsText(rows);
      const relative = parts.find((t) => /ago$/i.test(t)) || null;
      const viewsText = parts.find((t) => /view/i.test(t)) || '';
      items.push({
        id,
        title,
        relative,
        viewsText,
        liveNow: false,
        upcoming: false,
      });
      return;
    }
    const v = node.videoRenderer;
    if (v && /^[A-Za-z0-9_-]{11}$/.test(String(v.videoId || ''))) {
      const id = v.videoId;
      if (seen.has(id)) return;
      seen.add(id);
      const liveNow = (v.badges || []).some(
        (b) => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW',
      );
      items.push({
        id,
        title: textOf(v.title),
        relative: v.publishedTimeText?.simpleText || null,
        viewsText: v.viewCountText?.simpleText || '',
        liveNow,
        upcoming: Boolean(v.upcomingEventData),
      });
    }
  });
  return items;
}

export function parseChannelPage(data) {
  const profile = parseChannelProfile(data);
  const latestItems = parseChannelVideoItems(data);
  let oldestToken = null;
  walkJson(data, (node) => {
    for (const key of ['chipViewModel', 'chipCloudChipRenderer']) {
      const chip = node[key];
      if (!chip) continue;
      const label = textOf(chip.text).trim();
      if (!/^oldest$/i.test(label)) continue;
      const token = extractContinuationToken(chip.tapCommand || chip.navigationEndpoint || chip);
      if (token) oldestToken = token;
    }
  });
  const fallbackToken = extractContinuationToken(data);
  return { profile, latestItems, oldestToken, fallbackToken: extractPaginationToken(data) };
}

export function parseChannelContinuation(data) {
  return {
    items: parseChannelVideoItems(data),
    token: extractPaginationToken(data),
  };
}

/**
 * Start a channel's video archive. YouTube exposes an "Oldest" sort chip on the
 * Videos tab; we follow it so the server can walk oldest -> newest and stop at
 * the first post-cutoff upload. If a channel has no such chip, the initial
 * page is returned as a filtered fallback (all items, sorted by verified date).
 */
export async function fetchChannelArchiveStart(channelId) {
  if (!isValidChannelId(channelId)) throw new Error('Invalid channel id');
  const data = await innertube('browse', {
    browseId: channelId,
    params: CHANNEL_VIDEOS_PARAMS,
  });
  const page = parseChannelPage(data);
  if (!page.profile || page.profile.id !== channelId) {
    const err = new Error('Channel not found');
    err.code = 'CHANNEL_NOT_FOUND';
    err.status = 404;
    throw err;
  }
  if (!page.oldestToken) {
    return {
      profile: page.profile,
      items: page.latestItems,
      nextToken: null,
      oldestApplied: false,
    };
  }
  const oldest = await innertube('browse', { continuation: page.oldestToken });
  const parsed = parseChannelContinuation(oldest);
  return {
    profile: page.profile,
    items: parsed.items,
    nextToken: parsed.token,
    oldestApplied: true,
  };
}

export async function fetchChannelArchivePage(continuation) {
  const data = await innertube('browse', { continuation });
  return parseChannelContinuation(data);
}

export function parseChannelSearchResponse(data) {
  const channels = [];
  const seen = new Set();
  walkJson(data, (node) => {
    const c = node.channelRenderer;
    if (!c) return;
    const id = String(c.channelId || '');
    if (!isValidChannelId(id) || seen.has(id)) return;
    seen.add(id);
    const title = textOf(c.title);
    const handle = String(c.subscriberCountText?.simpleText || '').trim();
    const subscribersText = String(c.videoCountText?.simpleText || '').trim();
    const description = textOf(c.descriptionSnippet).trim();
    const avatarUrl = pickImage(c.thumbnail, { prefer: 'largest' });
    channels.push({
      id,
      title,
      handle,
      subscribersText,
      description,
      avatarUrl,
    });
  });
  return { channels, token: extractPaginationToken(data) };
}

/**
 * Channel search uses YouTube's channel-only search filter. Without a
 * continuation it runs the query; with one it fetches the next page.
 */
export async function searchYouTubeChannels(query, { continuation = null } = {}) {
  let data;
  if (continuation) {
    data = await innertube('search', { continuation });
  } else {
    data = await innertube('search', { query, params: CHANNEL_SEARCH_PARAMS });
  }
  return parseChannelSearchResponse(data);
}
