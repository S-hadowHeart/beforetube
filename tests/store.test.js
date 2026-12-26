import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { createStore, StoreError, isVideoId, isChannelId } from '../src/store.js';

const videoId = (n) => `v${String(n).padStart(10, '0')}`;
const channelId = (n) => `UC${String(n).padStart(22, 'a')}`;

function expectError(fn, code, status) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof StoreError);
    assert.equal(err.code, code);
    assert.equal(err.status, status);
    return true;
  });
}

function makeStore() {
  return createStore(':memory:');
}

test('ID guards mirror the YouTube formats', () => {
  assert.equal(isVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isVideoId('short'), false);
  assert.equal(isChannelId('UCsXVk37bltHxD1rDPwtNM8Q'), true);
  assert.equal(isChannelId('UC123'), false);
});

test('accounts: validation, scrypt hashes, case-insensitive usernames and sessions', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'beforetube-test-'));
  const dbFile = path.join(dir, 'test.db');
  const store = createStore(dbFile);
  try {
    expectError(() => store.register({ username: 'ab', password: 'password123' }), 'INVALID_USERNAME', 400);
    expectError(
      () => store.register({ username: 'bad name', password: 'password123' }),
      'INVALID_USERNAME',
      400,
    );
    expectError(
      () => store.register({ username: 'validname', password: 'short' }),
      'INVALID_PASSWORD',
      400,
    );
    expectError(
      () => store.register({ username: 'validname', password: 'x'.repeat(129) }),
      'INVALID_PASSWORD',
      400,
    );

    const user = store.register({
      username: 'Alice',
      password: 'password123',
      displayName: '  Alice   Example  ',
    });
    assert.equal(user.username, 'Alice');
    assert.equal(user.displayName, 'Alice Example');
    assert.ok(user.id > 0);

    const defaultName = store.register({ username: 'bob', password: 'password123' });
    assert.equal(defaultName.displayName, 'bob');

    expectError(
      () => store.register({ username: 'alice', password: 'otherpassword' }),
      'USERNAME_TAKEN',
      409,
    );

    assert.equal(store.authenticate({ username: 'alice', password: 'password123' })?.id, user.id);
    assert.equal(store.authenticate({ username: 'Alice', password: 'wrong-password' }), null);
    assert.equal(store.authenticate({ username: 'missing', password: 'password123' }), null);
    assert.equal(store.authenticate({ username: '', password: '' }), null);

    const raw = new DatabaseSync(dbFile);
    const row = raw.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    assert.match(row.password_hash, /^scrypt\$16384\$8\$1\$[0-9a-f]+\$[0-9a-f]+$/);
    assert.equal(row.password_hash.includes('password123'), false);

    const session = store.createSession(user.id);
    assert.match(session.token, /^[A-Za-z0-9_-]{43}$/);
    const hash = createHash('sha256').update(session.token).digest('hex');
    const stored = raw.prepare('SELECT token_hash, user_id FROM sessions').get();
    assert.equal(stored.token_hash, hash);
    assert.notEqual(stored.token_hash, session.token);
    assert.equal(stored.user_id, user.id);
    raw.close();

    assert.equal(store.getUserBySession(session.token)?.id, user.id);
    assert.equal(store.getUserBySession('not-a-session'), null);
    assert.equal(store.getUserBySession(''), null);
    assert.equal(store.getUserBySession(null), null);

    store.deleteSession(session.token);
    assert.equal(store.getUserBySession(session.token), null);
    store.deleteSession(session.token); // Deleting twice is harmless.
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('playlists: default list, CRUD, duplicates, ordering and validation', () => {
  const store = makeStore();
  try {
    const user = store.register({ username: 'playlistuser', password: 'password123' });
    const other = store.register({ username: 'otheruser', password: 'password123' });

    const initial = store.getLibrary(user.id);
    assert.deepEqual(
      initial.playlists.map((p) => ({ id: p.id, name: p.name, isDefault: p.isDefault })),
      [{ id: 'watch-later', name: 'Watch later', isDefault: true }],
    );

    expectError(() => store.createPlaylist(user.id, '   '), 'INVALID_PLAYLIST_NAME', 400);
    expectError(() => store.createPlaylist(user.id, 'Watch later'), 'RESERVED_PLAYLIST_NAME', 400);
    store.createPlaylist(user.id, '  Road   Trip  ');
    expectError(() => store.createPlaylist(user.id, 'road trip'), 'PLAYLIST_EXISTS', 409);

    const current = store.getLibrary(user.id);
    const custom = current.playlists.find((p) => !p.isDefault);
    assert.equal(custom.name, 'Road Trip');
    assert.ok(custom.id !== 'watch-later');
    const pid = custom.id;

    expectError(() => store.renamePlaylist(user.id, pid, 'Watch later'), 'RESERVED_PLAYLIST_NAME', 400);
    expectError(() => store.renamePlaylist(user.id, pid, ''), 'INVALID_PLAYLIST_NAME', 400);
    store.renamePlaylist(user.id, pid, 'Weekend');
    assert.equal(store.getLibrary(user.id).playlists.find((p) => p.id === pid).name, 'Weekend');

    store.createPlaylist(user.id, 'Second');
    const second = store.getLibrary(user.id).playlists.find((p) => p.name === 'Second');
    expectError(() => store.renamePlaylist(user.id, second.id, 'weekend'), 'PLAYLIST_EXISTS', 409);
    expectError(() => store.renamePlaylist(user.id, 'watch-later', 'New name'), 'CANNOT_MODIFY_DEFAULT', 400);
    expectError(() => store.deletePlaylist(user.id, 'watch-later'), 'CANNOT_MODIFY_DEFAULT', 400);
    expectError(() => store.deletePlaylist(user.id, '999999'), 'PLAYLIST_NOT_FOUND', 404);

    // Another account cannot touch this account's playlists.
    expectError(() => store.renamePlaylist(other.id, pid, 'Hijacked'), 'PLAYLIST_NOT_FOUND', 404);
    expectError(() => store.addPlaylistItem(other.id, pid, videoId(1)), 'PLAYLIST_NOT_FOUND', 404);
    assert.equal(store.getLibrary(other.id).playlists.length, 1);

    expectError(() => store.addPlaylistItem(user.id, pid, 'bad'), 'INVALID_VIDEO_ID', 400);
    expectError(() => store.addPlaylistItem(user.id, '999999', videoId(1)), 'PLAYLIST_NOT_FOUND', 404);

    store.addPlaylistItem(user.id, pid, videoId(1));
    store.addPlaylistItem(user.id, pid, videoId(2));
    store.addPlaylistItem(user.id, pid, videoId(3));
    store.addPlaylistItem(user.id, pid, videoId(2), { addedAt: '2000-01-01T00:00:00Z' });
    assert.deepEqual(store.getLibrary(user.id).playlists.find((p) => p.id === pid).videoIds, [
      videoId(3),
      videoId(2),
      videoId(1),
    ]);

    store.reorderPlaylist(user.id, pid, [videoId(1), videoId(2), videoId(3)]);
    assert.deepEqual(store.getLibrary(user.id).playlists.find((p) => p.id === pid).videoIds, [
      videoId(1),
      videoId(2),
      videoId(3),
    ]);

    expectError(() => store.reorderPlaylist(user.id, pid, 'nope'), 'INVALID_ORDER', 400);
    expectError(
      () => store.reorderPlaylist(user.id, pid, [videoId(1), videoId(1), videoId(3)]),
      'INVALID_ORDER',
      400,
    );
    expectError(
      () => store.reorderPlaylist(user.id, pid, [videoId(1), videoId(2)]),
      'INVALID_ORDER',
      409,
    );
    expectError(
      () => store.reorderPlaylist(user.id, pid, [videoId(1), videoId(2), videoId(4)]),
      'INVALID_ORDER',
      409,
    );

    store.removePlaylistItem(user.id, pid, videoId(2));
    assert.deepEqual(store.getLibrary(user.id).playlists.find((p) => p.id === pid).videoIds, [
      videoId(1),
      videoId(3),
    ]);

    // Watch later is separate from custom playlists and accepts items too.
    store.addPlaylistItem(user.id, 'watch-later', videoId(5));
    const after = store.getLibrary(user.id);
    assert.deepEqual(after.playlists.find((p) => p.isDefault).videoIds, [videoId(5)]);
    assert.deepEqual(after.playlists.find((p) => p.id === pid).videoIds, [videoId(1), videoId(3)]);

    store.deletePlaylist(user.id, second.id);
    assert.equal(store.getLibrary(user.id).playlists.some((p) => p.id === second.id), false);
    expectError(() => store.deletePlaylist(user.id, second.id), 'PLAYLIST_NOT_FOUND', 404);
  } finally {
    store.close();
  }
});

test('likes, history and subscriptions validate and persist', () => {
  const store = makeStore();
  try {
    const user = store.register({ username: 'libraryuser', password: 'password123' });
    expectError(() => store.setLike(user.id, 'bad', true), 'INVALID_VIDEO_ID', 400);

    store.setLike(user.id, videoId(1), true);
    store.setLike(user.id, videoId(2), true);
    store.setLike(user.id, videoId(1), true); // Idempotent.
    assert.deepEqual(new Set(store.getLibrary(user.id).liked), new Set([videoId(1), videoId(2)]));
    store.setLike(user.id, videoId(1), false);
    assert.deepEqual(store.getLibrary(user.id).liked, [videoId(2)]);
    store.setLike(user.id, videoId(1), false); // Removing a missing like is fine.

    expectError(() => store.recordHistory(user.id, { videoId: 'bad' }), 'INVALID_VIDEO_ID', 400);
    store.recordHistory(user.id, { videoId: videoId(1), position: 42, duration: 300 });
    let history = store.getLibrary(user.id).history;
    assert.equal(history.length, 1);
    assert.equal(history[0].id, videoId(1));
    assert.equal(history[0].position, 42);
    assert.equal(history[0].duration, 300);

    store.recordHistory(user.id, { videoId: videoId(1), position: 95 });
    history = store.getLibrary(user.id).history;
    assert.equal(history[0].position, 95);
    assert.equal(history[0].duration, 300);

    store.recordHistory(user.id, {
      videoId: videoId(2),
      position: -5,
      duration: 999999999,
      watchedAt: '2030-01-01T00:00:00Z',
    });
    history = store.getLibrary(user.id).history;
    assert.equal(history[0].id, videoId(2));
    assert.equal(history[0].position, 0);
    assert.equal(history[0].duration, 24 * 60 * 60);
    assert.equal(history[0].watchedAt, '2030-01-01T00:00:00.000Z');

    store.clearHistory(user.id);
    assert.deepEqual(store.getLibrary(user.id).history, []);

    expectError(
      () => store.addSubscription(user.id, { channelId: 'bad', title: 'Nope' }),
      'INVALID_CHANNEL_ID',
      400,
    );
    store.addSubscription(user.id, {
      channelId: channelId(1),
      title: '  Channel   One  ',
      avatarUrl: 'https://yt3.googleusercontent.com/avatar=s88',
    });
    let subs = store.getLibrary(user.id).subscriptions;
    assert.equal(subs.length, 1);
    assert.equal(subs[0].channelId, channelId(1));
    assert.equal(subs[0].title, 'Channel One');
    assert.equal(subs[0].avatarUrl, 'https://yt3.googleusercontent.com/avatar=s88');

    store.addSubscription(user.id, {
      channelId: channelId(1),
      title: 'Renamed Channel',
      avatarUrl: '',
    });
    subs = store.getLibrary(user.id).subscriptions;
    assert.equal(subs.length, 1);
    assert.equal(subs[0].title, 'Renamed Channel');
    assert.equal(subs[0].avatarUrl, 'https://yt3.googleusercontent.com/avatar=s88');

    store.addSubscription(user.id, {
      channelId: channelId(2),
      title: '',
      avatarUrl: 'javascript:alert(1)',
    });
    const unsafe = store.getLibrary(user.id).subscriptions.find((s) => s.channelId === channelId(2));
    assert.equal(unsafe.title, 'Unknown channel');
    assert.equal(unsafe.avatarUrl, '');

    store.removeSubscription(user.id, channelId(1));
    assert.equal(store.getLibrary(user.id).subscriptions.some((s) => s.channelId === channelId(1)), false);
    expectError(() => store.removeSubscription(user.id, 'bad'), 'INVALID_CHANNEL_ID', 400);
  } finally {
    store.close();
  }
});

test('importGuest merges guest saves without clobbering newer account data', () => {
  const store = makeStore();
  try {
    const user = store.register({ username: 'mergeuser', password: 'password123' });

    store.addPlaylistItem(user.id, 'watch-later', videoId(0));
    store.createPlaylist(user.id, 'Existing');
    const existing = store.getLibrary(user.id).playlists.find((p) => p.name === 'Existing');
    store.addPlaylistItem(user.id, existing.id, videoId(0));
    store.recordHistory(user.id, {
      videoId: videoId(0),
      position: 12,
      duration: 100,
      watchedAt: '2024-06-01T00:00:00Z',
    });

    expectError(() => store.importGuest(user.id, null), 'INVALID_IMPORT', 400);
    expectError(() => store.importGuest(user.id, []), 'INVALID_IMPORT', 400);
    expectError(() => store.importGuest(user.id, 'nope'), 'INVALID_IMPORT', 400);

    const importPayload = {
      watchLater: [videoId(1), 'bad', videoId(1)],
      liked: [videoId(0), videoId(2), 'bad'],
      history: [
        { id: videoId(0), watchedAt: '2020-01-01T00:00:00Z', position: 5, duration: 100 },
        { id: videoId(3), watchedAt: '2025-02-01T00:00:00Z', position: 33, duration: 200 },
        { id: 'bad' },
      ],
      subscriptions: [
        { channelId: channelId(1), title: 'Chan 1', avatarUrl: 'https://i.ytimg.com/a.jpg' },
        { channelId: 'bad' },
      ],
      playlists: [
        { name: 'existing', videoIds: [videoId(1)] },
        { name: 'Fresh Mix', videoIds: [videoId(2), 'bad', videoId(2)] },
        { name: 'Watch later', videoIds: [videoId(4)] },
        { name: '', videoIds: [videoId(4)] },
        null,
      ],
    };

    const lib = store.importGuest(user.id, importPayload);
    const watchLater = lib.playlists.find((p) => p.id === 'watch-later');
    assert.deepEqual(new Set(watchLater.videoIds), new Set([videoId(0), videoId(1)]));
    assert.equal(lib.playlists.some((p) => p.name === 'Fresh Mix'), true);
    assert.equal(lib.playlists.some((p) => p.name === 'Watch later' && !p.isDefault), false);
    assert.deepEqual(new Set(lib.liked), new Set([videoId(0), videoId(2)]));

    const existingAfter = lib.playlists.find((p) => p.id === existing.id);
    assert.deepEqual(new Set(existingAfter.videoIds), new Set([videoId(0), videoId(1)]));
    const fresh = lib.playlists.find((p) => p.name === 'Fresh Mix');
    assert.deepEqual(fresh.videoIds, [videoId(2)]);

    const history0 = lib.history.find((h) => h.id === videoId(0));
    assert.equal(history0.position, 12);
    assert.equal(history0.watchedAt, '2024-06-01T00:00:00.000Z');
    const history3 = lib.history.find((h) => h.id === videoId(3));
    assert.equal(history3.position, 33);

    const sub = lib.subscriptions.find((s) => s.channelId === channelId(1));
    assert.equal(sub.title, 'Chan 1');

    // Older guest history must not overwrite newer server history.
    const again = store.importGuest(user.id, {
      history: [{ id: videoId(3), watchedAt: '2024-01-01T00:00:00Z', position: 1 }],
    });
    const unchanged = again.history.find((h) => h.id === videoId(3));
    assert.equal(unchanged.position, 33);
  } finally {
    store.close();
  }
});
