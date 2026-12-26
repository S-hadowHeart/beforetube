// Channel pages and channel search on top of the verified archive.
//
// A channel's Videos tab is walked from Oldest toward Newest. Every candidate
// is date-verified through the same permanent metadata cache as the rest of
// the archive; the walk stops at the first confirmed on/after-cutoff upload.
// Nothing after that point can ever be returned.

import { randomUUID } from 'node:crypto';
import {
  CUTOFF_DATE,
  cardFromMeta,
  getVideoMeta,
  isBeforeCutoff,
  isValidVideoId,
  mapLimit,
  normalizeQuery,
} from './catalog.js';
import {
  CHANNEL_ID_RE,
  fetchChannelArchiveStart,
  fetchChannelArchivePage,
  searchYouTubeChannels,
  isValidChannelId,
} from './youtube.js';

export { isValidChannelId };

const SESSION_TTL_MS = 45 * 60 * 1000;
const PROFILE_TTL_MS = 30 * 60 * 1000;
const BATCH_TARGET = 12;
const MAX_ROUNDS = 5;
const UNVERIFIED_SKIP_LIMIT = 15;

const profileCache = new Map();
const sessions = new Map();
const channelSearchSessions = new Map();

const pruneTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastUsed > SESSION_TTL_MS) sessions.delete(id);
  }
  for (const [id, session] of channelSearchSessions) {
    if (now - session.lastUsed > SESSION_TTL_MS) channelSearchSessions.delete(id);
  }
  if (sessions.size > 300) {
    for (const id of sessions.keys()) {
      if (sessions.size <= 250) break;
      sessions.delete(id);
    }
  }
}, 5 * 60 * 1000);
pruneTimer.unref?.();

function makeSession(channelId, profile, nextToken, oldestApplied) {
  return {
    id: randomUUID(),
    channelId,
    profile,
    nextToken,
    oldestApplied,
    seen: new Set(),
    accepted: 0,
    scanned: 0,
    skipped: 0,
    stopped: false,
    stopReason: null,
    ended: false,
    lastUsed: Date.now(),
  };
}

async function verifyItems(items, session, { stopAtCutoff }) {
  const fresh = [];
  for (const item of items) {
    if (!item?.id || !isValidVideoId(item.id) || session.seen.has(item.id)) continue;
    session.seen.add(item.id);
    fresh.push(item);
  }
  if (!fresh.length) return [];

  const metas = await mapLimit(fresh, 6, async (item) => {
    try {
      return await getVideoMeta(item.id);
    } catch {
      return null;
    }
  });

  const accepted = [];
  for (let i = 0; i < fresh.length; i++) {
    const meta = metas[i];
    session.scanned += 1;
    if (!meta || !meta.title || !meta.date) {
      session.skipped += 1;
      continue;
    }
    if (meta.liveNow) {
      if (stopAtCutoff) {
        session.stopped = true;
        session.stopReason = 'live';
        break;
      }
      session.skipped += 1;
      continue;
    }
    if (!isBeforeCutoff(meta)) {
      if (stopAtCutoff) {
        session.stopped = true;
        session.stopReason = 'after_cutoff';
        break;
      }
      session.skipped += 1;
      continue;
    }
    session.accepted += 1;
    accepted.push(cardFromMeta(meta));
  }
  return accepted;
}

async function runBatch(session, firstItems = null) {
  let videos = [];
  let rounds = 0;

  let items = firstItems;
  while (rounds < MAX_ROUNDS && videos.length < BATCH_TARGET) {
    rounds += 1;
    if (!items) {
      if (!session.nextToken) {
        session.ended = true;
        break;
      }
      const page = await fetchChannelArchivePage(session.nextToken);
      session.nextToken = page.token;
      items = page.items;
    }

    const pageItems = items;
    items = null;
    const got = await verifyItems(pageItems, session, { stopAtCutoff: true });
    videos.push(...got);

    if (session.stopped) break;
    if (!session.nextToken) {
      session.ended = true;
      break;
    }
    if (session.skipped >= UNVERIFIED_SKIP_LIMIT && videos.length === 0 && rounds >= 2) {
      // Long runs of deleted/private uploads: stop rather than hammering
      // metadata lookups. A fresh visit can try again.
      session.ended = true;
      break;
    }
  }

  const hasMore =
    !session.stopped && !session.ended && Boolean(session.nextToken);
  session.lastUsed = Date.now();

  return {
    status: 'ok',
    channel: session.profile,
    videos,
    nextCursor: hasMore ? session.id : null,
    stopped: session.stopped,
    stopReason: session.stopReason || null,
    exhausted: !hasMore && !session.stopped,
    oldestApplied: session.oldestApplied,
    stats: {
      scanned: session.scanned,
      accepted: session.accepted,
      skipped: session.skipped,
    },
  };
}

async function startSession(channelId, start) {
  const profile = start.profile || profileCache.get(channelId)?.profile;
  if (profile) profileCache.set(channelId, { at: Date.now(), profile });

  const session = makeSession(
    channelId,
    profile,
    start.nextToken || null,
    Boolean(start.oldestApplied),
  );
  sessions.set(session.id, session);

  if (!session.oldestApplied) {
    // No Oldest sort chip: verify everything on the page and order the
    // verified pre-cutoff videos oldest -> newest ourselves. No continuation
    // is exposed because this list was not walked from the oldest upload.
    const verified = await verifyItems(start.items || [], session, { stopAtCutoff: false });
    verified.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    session.ended = true;
    session.lastUsed = Date.now();
    return {
      status: 'ok',
      channel: profile,
      videos: verified,
      nextCursor: null,
      stopped: false,
      stopReason: null,
      exhausted: true,
      oldestApplied: false,
      stats: {
        scanned: session.scanned,
        accepted: session.accepted,
        skipped: session.skipped,
      },
    };
  }

  return runBatch(session, start.items || []);
}

/**
 * Look up a channel's verified archive.
 * - `{ channelId }` starts a new walk.
 * - `{ cursor }` continues an active walk (410 semantics handled by caller).
 */
export async function lookupChannel({ channelId = null, cursor = null } = {}) {
  if (cursor) {
    const session = sessions.get(cursor);
    if (!session) return null;
    if (channelId && session.channelId !== channelId) return null;
    if (Date.now() - session.lastUsed > SESSION_TTL_MS) {
      sessions.delete(cursor);
      return null;
    }
    return runBatch(session);
  }

  if (!isValidChannelId(channelId)) return { status: 'invalid' };
  const cached = profileCache.get(channelId);
  const start = await fetchChannelArchiveStart(channelId);
  if (cached && Date.now() - cached.at < PROFILE_TTL_MS) {
    // Keep previously seen profile fields if YouTube omits part of the header.
    start.profile = { ...cached.profile, ...start.profile };
  }
  profileCache.set(channelId, { at: Date.now(), profile: start.profile });
  if (profileCache.size > 200) {
    for (const [id, entry] of profileCache) {
      if (profileCache.size <= 150) break;
      if (Date.now() - entry.at > PROFILE_TTL_MS || id !== channelId) profileCache.delete(id);
    }
  }
  return startSession(channelId, start);
}

// ---------------------------------------------------------------------------
// Channel search sessions
// ---------------------------------------------------------------------------

export async function startChannelSearch(rawQuery) {
  const query = normalizeQuery(rawQuery);
  if (!query) {
    const err = new Error('Type something to search for.');
    err.code = 'EMPTY_QUERY';
    err.status = 400;
    throw err;
  }
  const page = await searchYouTubeChannels(query);
  const session = {
    id: randomUUID(),
    query,
    token: page.token || null,
    checked: page.channels.length,
    lastUsed: Date.now(),
  };
  if (session.token) channelSearchSessions.set(session.id, session);
  return {
    channels: page.channels,
    nextCursor: session.token ? session.id : null,
    stats: { checked: session.checked },
  };
}

export async function continueChannelSearch(cursor) {
  const session = channelSearchSessions.get(cursor);
  if (!session) return null;
  if (Date.now() - session.lastUsed > SESSION_TTL_MS) {
    channelSearchSessions.delete(cursor);
    return null;
  }
  const page = await searchYouTubeChannels(session.query, { continuation: session.token });
  session.token = page.token || null;
  session.checked += page.channels.length;
  session.lastUsed = Date.now();
  if (!session.token) channelSearchSessions.delete(cursor);
  return {
    channels: page.channels,
    nextCursor: session.token ? session.id : null,
    stats: { checked: session.checked },
  };
}

export { CUTOFF_DATE, CHANNEL_ID_RE };
