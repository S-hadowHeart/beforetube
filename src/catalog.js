// The archive's data layer: cutoff enforcement, metadata cache, dynamic
// search sessions, curated home feed, related videos, and library lookups.

import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SORT_PARAMS,
  searchYouTube,
  fetchVideoMeta,
  fetchRelatedIds,
} from './youtube.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
// Overridable so a bundled runtime (e.g. the Android app) can keep its SQLite
// database and caches outside the replaceable code directory.
export const DATA_DIR = process.env.BEFORETUBE_DATA_DIR
  ? path.resolve(process.env.BEFORETUBE_DATA_DIR)
  : path.join(ROOT, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'cache.json');
const HOME_FILE = path.join(DATA_DIR, 'home.json');

export const CUTOFF_DATE = '2022-11-30';
export const CUTOFF_LABEL = 'Nov 30, 2022';
export const CUTOFF_EXPLANATION = 'Published before November 30, 2022';
const CUTOFF_MS = Date.parse(`${CUTOFF_DATE}T00:00:00Z`);
const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

const BATCH_TARGET = 20;
const MAX_ROUNDS_PER_BATCH = 5;
const SESSION_TTL_MS = 45 * 60 * 1000;
const UNAVAILABLE_TTL_MS = 10 * 60 * 1000;
const HOME_TARGET = 12;
const HOME_PER_CATEGORY_IN_ALL = 5;
const RELATED_LIMIT = 16;
const RELATED_TTL_MS = 10 * 60 * 1000;
const MAX_QUERY_LENGTH = 120;

export const HOME_CATEGORIES = [
  { id: 'music', name: 'Music', icon: 'music', queries: ['official music video'] },
  {
    id: 'gaming',
    name: 'Gaming',
    icon: 'gamepad',
    queries: ['minecraft', 'fortnite', 'call of duty'],
  },
  {
    id: 'movies',
    name: 'Movies',
    icon: 'film',
    queries: ['official trailer 2019', 'warner bros official trailer'],
  },
  {
    id: 'science',
    name: 'Science',
    icon: 'flask',
    queries: ['kurzgesagt', 'veritasium'],
  },
  { id: 'learning', name: 'Learning', icon: 'book', queries: ['ted ed'] },
  {
    id: 'technology',
    name: 'Technology',
    icon: 'cpu',
    queries: ['marques brownlee', 'gadgets'],
  },
  {
    id: 'cooking',
    name: 'Cooking',
    icon: 'utensils',
    queries: ['gordon ramsay', 'cooking recipes'],
  },
  {
    id: 'comedy',
    name: 'Comedy',
    icon: 'smile',
    queries: ['comedy sketches', 'key and peele'],
  },
  {
    id: 'sports',
    name: 'Sports',
    icon: 'trophy',
    queries: ['olympics'],
  },
  {
    id: 'history',
    name: 'History',
    icon: 'landmark',
    queries: ['history documentary', 'ancient history'],
  },
];

export const PUBLIC_CATEGORIES = HOME_CATEGORIES.map(({ id, name, icon }) => ({
  id,
  name,
  icon,
}));

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

export function isValidVideoId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
}

export function normalizeQuery(input) {
  if (typeof input !== 'string') return '';
  return input.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH);
}

export async function mapLimit(items, limit, fn) {
  const list = Array.from(items);
  const results = new Array(list.length);
  let next = 0;
  async function worker() {
    for (;;) {
      const index = next++;
      if (index >= list.length) return;
      results[index] = await fn(list[index], index);
    }
  }
  const workers = Array.from({ length: Math.min(limit, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/** Date-only, timezone-agnostic, strict: Nov 30, 2022 and later are out. */
export function isBeforeCutoff(meta) {
  return Boolean(
    meta &&
      !meta.unavailable &&
      !meta.liveNow &&
      typeof meta.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(meta.date) &&
      meta.date < CUTOFF_DATE,
  );
}

function makeSnippet(description) {
  const text = String(description || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 190 ? `${text.slice(0, 187).trimEnd()}…` : text;
}

export function cardFromMeta(meta) {
  return {
    id: meta.id,
    title: meta.title,
    author: meta.author,
    channelId: meta.channelId || '',
    views: meta.views,
    lengthSeconds: meta.lengthSeconds,
    publishDate: meta.publishDate,
    date: meta.date,
    snippet: makeSnippet(meta.description),
    category: meta.category || '',
  };
}

export function detailFromMeta(meta) {
  return {
    ...cardFromMeta(meta),
    description: meta.description || '',
    keywords: meta.keywords || [],
    liveContent: Boolean(meta.isLiveContent),
  };
}

function publicBlocked(meta) {
  return {
    id: meta.id,
    title: meta.title,
    author: meta.author,
    date: meta.date,
    publishDate: meta.publishDate,
    views: meta.views,
    lengthSeconds: meta.lengthSeconds,
    liveNow: Boolean(meta.liveNow),
  };
}

// ---------------------------------------------------------------------------
// Persistent metadata cache
// ---------------------------------------------------------------------------

const cache = { videos: {} };
const inflightVideos = new Map();
let saveTimer = null;
let dirty = false;

async function loadCache() {
  try {
    const raw = await readFile(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.videos === 'object') {
      for (const [id, meta] of Object.entries(parsed.videos)) {
        if (isValidVideoId(id) && meta && meta.id === id) cache.videos[id] = meta;
      }
    }
  } catch {
    // Missing or corrupt cache: start fresh.
  }
}

async function persistCache() {
  saveTimer = null;
  if (!dirty) return;
  dirty = false;
  try {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = `${CACHE_FILE}.tmp`;
    await writeFile(tmp, JSON.stringify(cache));
    await rename(tmp, CACHE_FILE);
  } catch (err) {
    console.error('[cache] could not save:', err.message);
  }
}

function scheduleSave() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    void persistCache();
  }, 700);
  saveTimer.unref?.();
}

export async function flushCache() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  await persistCache();
}

/**
 * Full metadata for a video, cached forever once valid. Returns null when
 * unavailable or the publish date cannot be verified.
 */
export async function getVideoMeta(videoId) {
  if (!isValidVideoId(videoId)) return null;
  const cached = cache.videos[videoId];
  if (cached && !cached.unavailable) return cached;
  if (
    cached?.unavailable &&
    Date.now() - Number(cached.unavailableAt || 0) < UNAVAILABLE_TTL_MS
  ) {
    return null;
  }
  if (inflightVideos.has(videoId)) return inflightVideos.get(videoId);

  const task = (async () => {
    let meta = null;
    try {
      meta = await fetchVideoMeta(videoId);
    } catch {
      meta = null;
    }
    if (meta && meta.title && meta.date) {
      cache.videos[videoId] = meta;
      scheduleSave();
      return meta;
    }
    cache.videos[videoId] = {
      id: videoId,
      unavailable: true,
      unavailableAt: Date.now(),
    };
    scheduleSave();
    return null;
  })().finally(() => inflightVideos.delete(videoId));

  inflightVideos.set(videoId, task);
  return task;
}

/**
 * Endpoint-facing lookup. Always re-checks the cutoff, even for cached data.
 */
export async function lookupVideo(videoId) {
  if (!isValidVideoId(videoId)) return { status: 'invalid' };
  const meta = await getVideoMeta(videoId);
  if (!meta) return { status: 'unavailable' };
  if (meta.liveNow) return { status: 'live', meta: publicBlocked(meta) };
  if (!isBeforeCutoff(meta)) return { status: 'after_cutoff', meta: publicBlocked(meta) };
  return { status: 'ok', meta, video: detailFromMeta(meta) };
}

export async function lookupManyVideos(ids) {
  const unique = [];
  const seen = new Set();
  for (const id of ids) {
    if (!isValidVideoId(id) || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
    if (unique.length >= 100) break;
  }
  const metas = await mapLimit(unique, 8, async (id) => {
    try {
      return await getVideoMeta(id);
    } catch {
      return null;
    }
  });
  return metas.filter(isBeforeCutoff).map(cardFromMeta);
}

// ---------------------------------------------------------------------------
// Dynamic search sessions
// ---------------------------------------------------------------------------

const sessions = new Map();

function parseRelativeAge(text) {
  if (!text) return null;
  const m = String(text).match(
    /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i,
  );
  if (!m) return null;
  return { n: Number(m[1]), unit: m[2].toLowerCase() };
}

/**
 * Cheap pre-filter for search snippets that are unambiguously newer than the
 * cutoff. Anything that could plausibly be old enough is date-checked exactly.
 */
function isClearlyTooNew(relativeText) {
  const rel = parseRelativeAge(relativeText);
  if (!rel) return false;
  if (rel.unit !== 'year') return true;
  const cutoffAgeYears = (Date.now() - CUTOFF_MS) / YEAR_MS;
  // "N years ago" is at least N years old, but YouTube rounds. Only drop it
  // when even the most generous reading is still safely after the cutoff.
  return rel.n + 1 <= cutoffAgeYears - 0.25;
}

function createStreams(sort) {
  // The requested sort first, then the other two as date-verification
  // top-up sources (each returns different candidates for the same query).
  const order = ['relevance', 'views', 'rating'];
  if (sort === 'views') order.unshift('views');
  if (sort === 'rating') order.unshift('rating');
  const sorted = [...new Set(order)];
  return sorted.map((key) => ({
    params: SORT_PARAMS[key],
    token: null,
    exhausted: false,
    failures: 0,
  }));
}

async function produceBatch(session) {
  const out = [];
  while (out.length < BATCH_TARGET && session.backlog.length) {
    out.push(session.backlog.shift());
  }

  let lastError = null;
  let allFailed = false;
  let rounds = 0;

  while (out.length < BATCH_TARGET && rounds < MAX_ROUNDS_PER_BATCH) {
    const active = session.streams.filter((s) => !s.exhausted);
    if (!active.length) break;
    rounds++;

    const pages = await Promise.all(
      active.map(async (stream) => {
        try {
          const page = await searchYouTube(session.query, {
            params: stream.params,
            continuation: stream.token,
          });
          stream.token = page.token;
          stream.failures = 0;
          if (!page.token) stream.exhausted = true;
          return { stream, items: page.items, error: null };
        } catch (err) {
          stream.failures += 1;
          if (stream.failures >= 2) stream.exhausted = true;
          return { stream, items: [], error: err };
        }
      }),
    );
    allFailed = pages.every((p) => p.error);

    for (const page of pages) {
      if (page.error) {
        lastError = page.error;
        continue;
      }
      lastError = null;

      const fresh = [];
      for (const item of page.items) {
        if (!item.id || session.seen.has(item.id)) continue;
        session.seen.add(item.id);
        session.scanned += 1;
        fresh.push(item);
      }

      const maybe = [];
      for (const item of fresh) {
        if (item.liveNow || item.upcoming || isClearlyTooNew(item.relative)) {
          session.filtered += 1;
          continue;
        }
        maybe.push(item);
      }
      if (!maybe.length) continue;

      const checked = await mapLimit(maybe, 8, async (item) => {
        let meta = null;
        try {
          meta = await getVideoMeta(item.id);
        } catch {
          meta = null;
        }
        return { item, meta };
      });

      for (const { meta } of checked) {
        if (isBeforeCutoff(meta)) {
          session.acceptedTotal += 1;
          out.push(cardFromMeta(meta));
        } else {
          session.filtered += 1;
        }
      }
    }
  }

  if (!out.length && !session.backlog.length && allFailed && lastError) {
    throw lastError;
  }
  if (out.length > BATCH_TARGET) {
    session.backlog.push(...out.splice(BATCH_TARGET));
  }
  return out;
}

async function runBatch(session) {
  const videos = await produceBatch(session);
  session.returnedCount += videos.length;
  session.lastUsed = Date.now();
  const hasMore =
    videos.length > 0 &&
    (session.backlog.length > 0 || session.streams.some((s) => !s.exhausted));
  return {
    videos,
    nextCursor: hasMore ? session.id : null,
    stats: {
      scanned: session.scanned,
      filtered: session.filtered,
      found: session.acceptedTotal,
    },
  };
}

function pruneSessions() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastUsed > SESSION_TTL_MS) sessions.delete(id);
  }
  while (sessions.size > 250) {
    const oldest = sessions.keys().next().value;
    sessions.delete(oldest);
  }
}
const sessionTimer = setInterval(pruneSessions, 5 * 60 * 1000);
sessionTimer.unref?.();

export async function startSearch(rawQuery, rawSort = 'relevance') {
  const query = normalizeQuery(rawQuery);
  if (!query) {
    const err = new Error('Type something to search for.');
    err.status = 400;
    err.code = 'EMPTY_QUERY';
    throw err;
  }
  const sort = ['relevance', 'views', 'rating'].includes(rawSort) ? rawSort : 'relevance';
  const session = {
    id: randomUUID(),
    query,
    sort,
    streams: createStreams(sort),
    seen: new Set(),
    backlog: [],
    scanned: 0,
    filtered: 0,
    acceptedTotal: 0,
    returnedCount: 0,
    lastUsed: Date.now(),
  };
  sessions.set(session.id, session);
  return runBatch(session);
}

export async function continueSearch(cursor) {
  const session = sessions.get(cursor);
  if (!session) return null;
  return runBatch(session);
}

// ---------------------------------------------------------------------------
// Home feed (view-sorted, date-verified, persisted to data/home.json)
// ---------------------------------------------------------------------------

let homeData = null;
let homePromise = null;
let homeChecked = false;

async function collectForQuery(query, limit) {
  const cards = [];
  const seen = new Set();
  let token = null;
  let rounds = 0;

  while (cards.length < limit && rounds < 10) {
    let page;
    try {
      page = await searchYouTube(query, {
        params: SORT_PARAMS.views,
        continuation: token,
      });
    } catch (err) {
      if (!rounds) throw err;
      break;
    }
    rounds += 1;
    token = page.token;

    const maybe = [];
    for (const item of page.items) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      if (item.liveNow || item.upcoming || isClearlyTooNew(item.relative)) continue;
      maybe.push(item);
    }
    const metas = await mapLimit(maybe, 8, async (item) => {
      try {
        return await getVideoMeta(item.id);
      } catch {
        return null;
      }
    });
    for (const meta of metas) {
      if (cards.length >= limit) break;
      if (isBeforeCutoff(meta)) cards.push(cardFromMeta(meta));
    }
    if (!token) break;
  }
  return cards;
}

function interleave(lists, limit = Infinity) {
  const out = [];
  const seen = new Set();
  let index = 0;
  let added = true;
  while (added && out.length < limit) {
    added = false;
    for (const list of lists) {
      const item = list[index];
      if (!item) continue;
      added = true;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= limit) break;
    }
    index += 1;
  }
  return out;
}

export async function buildHome() {
  const categories = await mapLimit(HOME_CATEGORIES, 2, async (category) => {
    const perQuery = Math.ceil(HOME_TARGET / category.queries.length);
    const results = await Promise.all(
      category.queries.map(async (query) => {
        try {
          return await collectForQuery(query, perQuery);
        } catch (err) {
          console.error(`[home] "${query}" failed: ${err.message}`);
          return [];
        }
      }),
    );
    let videos = interleave(results, HOME_TARGET);
    if (videos.length < HOME_TARGET && category.queries.length > 1) {
      // Top up from the first query if one of the companion queries came up short.
      try {
        const extra = await collectForQuery(category.queries[0], HOME_TARGET + 4);
        videos = interleave([videos, extra], HOME_TARGET);
      } catch {
        // Keep what we have.
      }
    }
    return { id: category.id, name: category.name, icon: category.icon, videos };
  });

  const allLists = categories.map((c) => c.videos.slice(0, HOME_PER_CATEGORY_IN_ALL));
  const data = {
    generatedAt: new Date().toISOString(),
    cutoffDate: CUTOFF_DATE,
    cutoffLabel: CUTOFF_LABEL,
    categories,
    all: interleave(allLists),
  };

  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${HOME_FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(data));
  await rename(tmp, HOME_FILE);
  homeData = data;
  return data;
}

function looksLikeValidHome(data) {
  return Boolean(
    data &&
      data.cutoffDate === CUTOFF_DATE &&
      Array.isArray(data.categories) &&
      Array.isArray(data.all) &&
      data.categories.length,
  );
}

async function readHomeFile() {
  try {
    const parsed = JSON.parse(await readFile(HOME_FILE, 'utf8'));
    return looksLikeValidHome(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function initHome() {
  if (homeChecked) return homeData;
  homeChecked = true;
  homeData = await readHomeFile();
  const ageMs = homeData ? Date.now() - Date.parse(homeData.generatedAt || 0) : Infinity;
  if (!homeData || ageMs > 14 * 24 * 60 * 60 * 1000) {
    // Refresh stale/missing data in the background; first load builds on demand.
    const task = homeData ? buildHome() : getHomeData();
    void task.catch((err) => console.error('[home] refresh failed:', err.message));
  }
  return homeData;
}

export async function getHomeData() {
  if (homeData) return homeData;
  if (!homePromise) {
    homePromise = (async () => {
      const onDisk = await readHomeFile();
      if (onDisk) {
        homeData = onDisk;
        return homeData;
      }
      return buildHome();
    })().finally(() => {
      homePromise = null;
    });
  }
  return homePromise;
}

// ---------------------------------------------------------------------------
// Related videos
// ---------------------------------------------------------------------------

const relatedCache = new Map();

async function getRelated(videoId, currentMeta = null) {
  const cached = relatedCache.get(videoId);
  if (cached && Date.now() - cached.at < RELATED_TTL_MS) return cached.videos;

  const current = currentMeta || (await getVideoMeta(videoId));
  const seen = new Set([videoId]);
  const videos = [];

  const addMeta = (meta) => {
    if (videos.length >= RELATED_LIMIT) return;
    if (!isBeforeCutoff(meta) || seen.has(meta.id)) return;
    seen.add(meta.id);
    videos.push(cardFromMeta(meta));
  };

  const ids = await fetchRelatedIds(videoId);
  const metas = await mapLimit(ids.slice(0, 30), 8, async (id) => {
    try {
      return await getVideoMeta(id);
    } catch {
      return null;
    }
  });
  for (const meta of metas) {
    addMeta(meta);
    if (videos.length >= RELATED_LIMIT) break;
  }

  // Top up from the same channel if YouTube's suggestions were mostly newer
  // than the cutoff.
  if (videos.length < 10 && current?.author) {
    try {
      const channelCards = await collectForQuery(current.author, 12);
      for (const card of channelCards) {
        if (videos.length >= RELATED_LIMIT) break;
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        videos.push(card);
      }
    } catch {
      // Ignore; return what we have.
    }
  }

  const limited = videos.slice(0, RELATED_LIMIT);
  relatedCache.set(videoId, { at: Date.now(), videos: limited });
  return limited;
}

export async function lookupRelated(videoId) {
  const lookup = await lookupVideo(videoId);
  if (lookup.status !== 'ok') return { status: lookup.status, meta: lookup.meta || null };
  const videos = await getRelated(videoId, lookup.meta);
  return { status: 'ok', videos };
}

export function clearRelatedCache(videoId = null) {
  if (videoId) relatedCache.delete(videoId);
  else relatedCache.clear();
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

await loadCache();
