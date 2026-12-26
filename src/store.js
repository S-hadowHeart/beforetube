// Local accounts and per-user library, stored in a zero-dependency SQLite
// database using Node's built-in node:sqlite module.
//
// Security notes:
// - Passwords are hashed with scrypt + a per-user random salt; plaintext is
//   never stored or logged.
// - Sessions are random 256-bit tokens. Only their SHA-256 hashes live in the
//   database; the raw token is sent once in an HttpOnly, SameSite=Lax cookie.

import { DatabaseSync } from 'node:sqlite';
import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_RE = /^UC[A-Za-z0-9_-]{22}$/;
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,24}$/;
const SESSION_DAYS = 30;

export class StoreError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.status = status;
  }
}

export function isVideoId(id) {
  return typeof id === 'string' && VIDEO_RE.test(id);
}
export function isChannelId(id) {
  return typeof id === 'string' && CHANNEL_RE.test(id);
}

function iso(ms = Date.now()) {
  return new Date(ms).toISOString();
}

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt}$${hash.toString('hex')}`;
}

function verifyPassword(password, encoded) {
  try {
    const parts = String(encoded).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, salt, hashHex] = parts;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function tokenHash(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name || row.username,
    createdAt: row.created_at,
  };
}

function cleanUsername(raw) {
  const username = String(raw ?? '').trim();
  if (!USERNAME_RE.test(username)) {
    throw new StoreError(
      'INVALID_USERNAME',
      400,
      'Username must be 3–24 characters using letters, numbers, dot, dash, or underscore.',
    );
  }
  return username;
}

function cleanDisplayName(raw, fallback) {
  const value = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return value || fallback;
}

function cleanPassword(raw) {
  const password = String(raw ?? '');
  if (password.length < 8 || password.length > 128) {
    throw new StoreError('INVALID_PASSWORD', 400, 'Password must be between 8 and 128 characters.');
  }
  return password;
}

function cleanPlaylistName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) throw new StoreError('INVALID_PLAYLIST_NAME', 400, 'Give the playlist a name.');
  if (/^watch later$/i.test(name)) {
    throw new StoreError('RESERVED_PLAYLIST_NAME', 400, '“Watch later” is reserved for the default playlist.');
  }
  return name;
}

function cleanHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    if (url.href.length > 600) return '';
    return url.href;
  } catch {
    return '';
  }
}

function clampNumber(value, min, max, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function createStore(dbPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  if (dbPath !== ':memory:') {
    try {
      db.exec('PRAGMA journal_mode = WAL;');
    } catch {
      // WAL is an optimization; continue even if the filesystem disallows it.
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL COLLATE NOCASE,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (user_id, name)
    );
    CREATE TABLE IF NOT EXISTS playlist_items (
      playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      video_id TEXT NOT NULL,
      added_at TEXT NOT NULL,
      position REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (playlist_id, video_id)
    );
    CREATE TABLE IF NOT EXISTS likes (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      video_id TEXT NOT NULL,
      liked_at TEXT NOT NULL,
      PRIMARY KEY (user_id, video_id)
    );
    CREATE TABLE IF NOT EXISTS history (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      video_id TEXT NOT NULL,
      watched_at TEXT NOT NULL,
      position REAL NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, video_id)
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      avatar_url TEXT NOT NULL DEFAULT '',
      subscribed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, channel_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_playlists_user ON playlists(user_id);
    CREATE INDEX IF NOT EXISTS idx_playlist_items_playlist ON playlist_items(playlist_id);
    CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id, watched_at DESC);
    CREATE INDEX IF NOT EXISTS idx_likes_user ON likes(user_id, liked_at DESC);
    CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id, subscribed_at DESC);
  `);

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure.
      }
      throw err;
    }
  }

  function mapUnique(err, code, message) {
    if (String(err?.message || '').includes('UNIQUE constraint failed')) {
      throw new StoreError(code, 409, message);
    }
    throw err;
  }

  // -------------------------------------------------------------------------
  // Accounts & sessions
  // -------------------------------------------------------------------------

  function getUserById(id) {
    return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
  }

  function getUserByUsername(username) {
    return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);
  }

  function createDefaultPlaylist(userId) {
    db.prepare(
      'INSERT INTO playlists (user_id, name, is_default, created_at) VALUES (?, ?, 1, ?)',
    ).run(userId, 'Watch later', iso());
  }

  function register({ username: rawUsername, password: rawPassword, displayName: rawDisplayName } = {}) {
    const username = cleanUsername(rawUsername);
    const password = cleanPassword(rawPassword);
    const displayName = cleanDisplayName(rawDisplayName, username);
    if (getUserByUsername(username)) {
      throw new StoreError('USERNAME_TAKEN', 409, 'That username is already taken.');
    }
    const passwordHash = hashPassword(password);
    try {
      return tx(() => {
        const info = db
          .prepare(
            'INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)',
          )
          .run(username, displayName, passwordHash, iso());
        const id = Number(info.lastInsertRowid);
        createDefaultPlaylist(id);
        return getUserById(id);
      });
    } catch (err) {
      return mapUnique(err, 'USERNAME_TAKEN', 'That username is already taken.');
    }
  }

  function authenticate({ username: rawUsername, password: rawPassword } = {}) {
    const username = String(rawUsername ?? '').trim();
    const password = String(rawPassword ?? '');
    if (!username || !password) return null;
    const row = getUserByUsername(username);
    if (!row) {
      // Burn comparable work for unknown usernames.
      hashPassword('invalid-password-placeholder');
      return null;
    }
    if (!verifyPassword(password, row.password_hash)) return null;
    return publicUser(row);
  }

  function createSession(userId) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const expires = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(iso(now));
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    ).run(tokenHash(token), userId, iso(now), iso(expires));
    return { token, expiresAt: iso(expires) };
  }

  function getUserBySession(token) {
    if (!token || typeof token !== 'string') return null;
    const row = db
      .prepare(
        `SELECT u.*, s.expires_at AS session_expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash(token));
    if (!row) return null;
    if (Date.parse(row.session_expires_at) <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
      return null;
    }
    return publicUser(row);
  }

  function deleteSession(token) {
    if (!token) return;
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
  }

  // -------------------------------------------------------------------------
  // Library reads
  // -------------------------------------------------------------------------

  function resolvePlaylist(userId, pid) {
    if (pid === 'watch-later' || pid === 'wl' || pid === 'watchLater') {
      return db.prepare('SELECT * FROM playlists WHERE user_id = ? AND is_default = 1').get(userId) || null;
    }
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0) return null;
    return db.prepare('SELECT * FROM playlists WHERE id = ? AND user_id = ?').get(n, userId) || null;
  }

  function playlistIds(playlistId) {
    return db
      .prepare(
        'SELECT video_id FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC, added_at DESC',
      )
      .all(playlistId)
      .map((row) => row.video_id);
  }

  function getLibrary(userId) {
    const playlistRows = db
      .prepare('SELECT * FROM playlists WHERE user_id = ? ORDER BY is_default DESC, id ASC')
      .all(userId);
    const playlists = playlistRows.map((row) => ({
      id: row.is_default ? 'watch-later' : String(row.id),
      name: row.name,
      isDefault: Boolean(row.is_default),
      videoIds: playlistIds(row.id),
    }));

    const liked = db
      .prepare('SELECT video_id FROM likes WHERE user_id = ? ORDER BY liked_at DESC LIMIT 500')
      .all(userId)
      .map((row) => row.video_id);

    const history = db
      .prepare(
        'SELECT video_id, watched_at, position, duration FROM history WHERE user_id = ? ORDER BY watched_at DESC LIMIT 300',
      )
      .all(userId)
      .map((row) => ({
        id: row.video_id,
        watchedAt: row.watched_at,
        position: Number(row.position) || 0,
        duration: Number(row.duration) || 0,
      }));

    const subscriptions = db
      .prepare(
        'SELECT channel_id, title, avatar_url, subscribed_at FROM subscriptions WHERE user_id = ? ORDER BY subscribed_at DESC',
      )
      .all(userId)
      .map((row) => ({
        channelId: row.channel_id,
        title: row.title,
        avatarUrl: row.avatar_url || '',
        subscribedAt: row.subscribed_at,
      }));

    return { playlists, liked, history, subscriptions };
  }

  // -------------------------------------------------------------------------
  // Playlist mutations
  // -------------------------------------------------------------------------

  function createPlaylist(userId, rawName) {
    const name = cleanPlaylistName(rawName);
    try {
      db.prepare(
        'INSERT INTO playlists (user_id, name, is_default, created_at) VALUES (?, ?, 0, ?)',
      ).run(userId, name, iso());
    } catch (err) {
      mapUnique(err, 'PLAYLIST_EXISTS', 'You already have a playlist with that name.');
    }
  }

  function renamePlaylist(userId, pid, rawName) {
    const playlist = resolvePlaylist(userId, pid);
    if (!playlist) throw new StoreError('PLAYLIST_NOT_FOUND', 404, 'Playlist not found.');
    if (playlist.is_default) {
      throw new StoreError('CANNOT_MODIFY_DEFAULT', 400, 'Watch later cannot be renamed.');
    }
    const name = cleanPlaylistName(rawName);
    try {
      db.prepare('UPDATE playlists SET name = ? WHERE id = ? AND user_id = ?').run(
        name,
        playlist.id,
        userId,
      );
    } catch (err) {
      mapUnique(err, 'PLAYLIST_EXISTS', 'You already have a playlist with that name.');
    }
  }

  function deletePlaylist(userId, pid) {
    const playlist = resolvePlaylist(userId, pid);
    if (!playlist) throw new StoreError('PLAYLIST_NOT_FOUND', 404, 'Playlist not found.');
    if (playlist.is_default) {
      throw new StoreError('CANNOT_MODIFY_DEFAULT', 400, 'Watch later cannot be deleted.');
    }
    db.prepare('DELETE FROM playlists WHERE id = ? AND user_id = ?').run(playlist.id, userId);
  }

  function addPlaylistItem(userId, pid, videoId, { addedAt = null } = {}) {
    if (!isVideoId(videoId)) {
      throw new StoreError('INVALID_VIDEO_ID', 400, 'That video id is not valid.');
    }
    const playlist = resolvePlaylist(userId, pid);
    if (!playlist) throw new StoreError('PLAYLIST_NOT_FOUND', 404, 'Playlist not found.');
    const exists = db
      .prepare('SELECT 1 FROM playlist_items WHERE playlist_id = ? AND video_id = ?')
      .get(playlist.id, videoId);
    if (exists) return;
    const min = db
      .prepare('SELECT COALESCE(MIN(position), 0) AS minPos FROM playlist_items WHERE playlist_id = ?')
      .get(playlist.id).minPos;
    db.prepare(
      'INSERT INTO playlist_items (playlist_id, video_id, added_at, position) VALUES (?, ?, ?, ?)',
    ).run(playlist.id, videoId, addedAt || iso(), Number(min) - 1);
  }

  function removePlaylistItem(userId, pid, videoId) {
    const playlist = resolvePlaylist(userId, pid);
    if (!playlist) throw new StoreError('PLAYLIST_NOT_FOUND', 404, 'Playlist not found.');
    db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND video_id = ?').run(
      playlist.id,
      videoId,
    );
  }

  function reorderPlaylist(userId, pid, rawIds) {
    const playlist = resolvePlaylist(userId, pid);
    if (!playlist) throw new StoreError('PLAYLIST_NOT_FOUND', 404, 'Playlist not found.');
    if (!Array.isArray(rawIds) || rawIds.length > 500) {
      throw new StoreError('INVALID_ORDER', 400, 'Send the playlist’s video ids in the new order.');
    }
    const ids = [];
    const seen = new Set();
    for (const id of rawIds) {
      if (!isVideoId(id) || seen.has(id)) {
        throw new StoreError('INVALID_ORDER', 400, 'The new order contains an invalid video id.');
      }
      seen.add(id);
      ids.push(id);
    }
    const current = playlistIds(playlist.id);
    if (current.length !== ids.length || current.some((id) => !seen.has(id))) {
      throw new StoreError('INVALID_ORDER', 409, 'The playlist changed. Reload and try reordering again.');
    }
    tx(() => {
      const update = db.prepare(
        'UPDATE playlist_items SET position = ? WHERE playlist_id = ? AND video_id = ?',
      );
      ids.forEach((id, index) => update.run(index, playlist.id, id));
    });
  }

  // -------------------------------------------------------------------------
  // Likes, history, subscriptions
  // -------------------------------------------------------------------------

  function setLike(userId, videoId, liked) {
    if (!isVideoId(videoId)) {
      throw new StoreError('INVALID_VIDEO_ID', 400, 'That video id is not valid.');
    }
    if (liked) {
      db.prepare('INSERT OR IGNORE INTO likes (user_id, video_id, liked_at) VALUES (?, ?, ?)').run(
        userId,
        videoId,
        iso(),
      );
    } else {
      db.prepare('DELETE FROM likes WHERE user_id = ? AND video_id = ?').run(userId, videoId);
    }
  }

  function recordHistory(userId, { videoId, position = null, duration = null, watchedAt = null } = {}) {
    if (!isVideoId(videoId)) {
      throw new StoreError('INVALID_VIDEO_ID', 400, 'That video id is not valid.');
    }
    const existing = db
      .prepare('SELECT position, duration, watched_at FROM history WHERE user_id = ? AND video_id = ?')
      .get(userId, videoId);
    const nextPosition =
      position === null || position === undefined || !Number.isFinite(Number(position))
        ? Number(existing?.position) || 0
        : clampNumber(position, 0, 24 * 60 * 60, 0);
    const nextDuration =
      duration === null || duration === undefined || !Number.isFinite(Number(duration))
        ? Number(existing?.duration) || 0
        : clampNumber(duration, 0, 24 * 60 * 60, 0);
    const whenMs = watchedAt ? Date.parse(watchedAt) : Date.now();
    const when = Number.isFinite(whenMs) ? iso(whenMs) : iso();
    db.prepare(
      `INSERT INTO history (user_id, video_id, watched_at, position, duration)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, video_id) DO UPDATE SET
         watched_at = excluded.watched_at,
         position = excluded.position,
         duration = excluded.duration`,
    ).run(userId, videoId, when, nextPosition, nextDuration);
  }

  function clearHistory(userId) {
    db.prepare('DELETE FROM history WHERE user_id = ?').run(userId);
  }

  function addSubscription(userId, { channelId, title, avatarUrl } = {}) {
    if (!isChannelId(channelId)) {
      throw new StoreError('INVALID_CHANNEL_ID', 400, 'That channel id is not valid.');
    }
    const cleanTitle =
      String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) || 'Unknown channel';
    const cleanAvatar = cleanHttpUrl(avatarUrl);
    db.prepare(
      `INSERT INTO subscriptions (user_id, channel_id, title, avatar_url, subscribed_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, channel_id) DO UPDATE SET
         title = excluded.title,
         avatar_url = CASE WHEN excluded.avatar_url != '' THEN excluded.avatar_url ELSE subscriptions.avatar_url END`,
    ).run(userId, channelId, cleanTitle, cleanAvatar, iso());
  }

  function removeSubscription(userId, channelId) {
    if (!isChannelId(channelId)) {
      throw new StoreError('INVALID_CHANNEL_ID', 400, 'That channel id is not valid.');
    }
    db.prepare('DELETE FROM subscriptions WHERE user_id = ? AND channel_id = ?').run(
      userId,
      channelId,
    );
  }

  // -------------------------------------------------------------------------
  // Guest -> account merge
  // -------------------------------------------------------------------------

  function importGuest(userId, payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new StoreError('INVALID_IMPORT', 400, 'Guest library data must be a JSON object.');
    }
    const watchLater = Array.isArray(payload.watchLater) ? payload.watchLater.slice(0, 500) : [];
    const liked = Array.isArray(payload.liked) ? payload.liked.slice(0, 500) : [];
    const history = Array.isArray(payload.history) ? payload.history.slice(0, 500) : [];
    const subscriptions = Array.isArray(payload.subscriptions)
      ? payload.subscriptions.slice(0, 200)
      : [];
    const playlists = Array.isArray(payload.playlists) ? payload.playlists.slice(0, 50) : [];

    tx(() => {
      for (const item of watchLater) {
        if (isVideoId(item)) addPlaylistItem(userId, 'watch-later', item);
      }
      for (const item of liked) {
        if (isVideoId(item)) setLike(userId, item, true);
      }
      for (const item of history) {
        if (!item || !isVideoId(item.id)) continue;
        const existing = db
          .prepare('SELECT watched_at FROM history WHERE user_id = ? AND video_id = ?')
          .get(userId, item.id);
        const incomingMs = Date.parse(item.watchedAt || '');
        const existingMs = existing ? Date.parse(existing.watched_at) : 0;
        if (!existing || (Number.isFinite(incomingMs) && incomingMs > existingMs)) {
          recordHistory(userId, {
            videoId: item.id,
            position: item.position,
            duration: item.duration,
            watchedAt: Number.isFinite(incomingMs) ? item.watchedAt : undefined,
          });
        }
      }
      for (const sub of subscriptions) {
        if (!sub || !isChannelId(sub.channelId)) continue;
        addSubscription(userId, {
          channelId: sub.channelId,
          title: sub.title,
          avatarUrl: sub.avatarUrl,
        });
      }
      for (const list of playlists) {
        if (!list || typeof list !== 'object') continue;
        let name;
        try {
          name = cleanPlaylistName(list.name);
        } catch {
          continue;
        }
        let target = db
          .prepare('SELECT * FROM playlists WHERE user_id = ? AND name = ? COLLATE NOCASE')
          .get(userId, name);
        if (!target) {
          try {
            db.prepare(
              'INSERT INTO playlists (user_id, name, is_default, created_at) VALUES (?, ?, 0, ?)',
            ).run(userId, name, iso());
          } catch (err) {
            mapUnique(err, 'PLAYLIST_EXISTS', 'You already have a playlist with that name.');
          }
          target = db
            .prepare('SELECT * FROM playlists WHERE user_id = ? AND name = ? COLLATE NOCASE')
            .get(userId, name);
        }
        if (!target) continue;
        for (const id of Array.isArray(list.videoIds) ? list.videoIds.slice(0, 500) : []) {
          if (!isVideoId(id)) continue;
          addPlaylistItem(userId, String(target.id), id);
        }
      }
    });

    return getLibrary(userId);
  }

  function close() {
    try {
      db.close();
    } catch {
      // Already closed.
    }
  }

  return {
    register,
    authenticate,
    createSession,
    getUserBySession,
    deleteSession,
    getLibrary,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addPlaylistItem,
    removePlaylistItem,
    reorderPlaylist,
    setLike,
    recordHistory,
    clearHistory,
    addSubscription,
    removeSubscription,
    importGuest,
    close,
  };
}
