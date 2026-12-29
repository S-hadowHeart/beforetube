import test from 'node:test';
import assert from 'node:assert/strict';
import { mediaControlPayload, playbackErrorMessage } from '../public/js/player.js';

test('playbackErrorMessage explains YouTube embed error codes', () => {
  assert.match(playbackErrorMessage(101), /disabled playback on other websites.*error 101/i);
  assert.match(playbackErrorMessage(150), /disabled playback on other websites.*error 150/i);
  assert.match(playbackErrorMessage(100), /private, removed, or otherwise unavailable.*error 100/i);
  assert.match(playbackErrorMessage(153), /valid Referer.*error 153/i);
  assert.match(playbackErrorMessage(2), /rejected the player request.*error 2/i);
  assert.match(playbackErrorMessage(5), /HTML5.*error 5/i);
  assert.match(playbackErrorMessage(42), /error 42/i);
  assert.match(playbackErrorMessage(NaN), /embed/i);
});

test('playbackErrorMessage points bare loopback origins to localhost on error 153', () => {
  const previous = globalThis.window;
  try {
    globalThis.window = { location: { hostname: '127.0.0.1', port: '3001' } };
    assert.match(playbackErrorMessage(153), /localhost:3001/);
    globalThis.window = { location: { hostname: 'localhost', port: '3001' } };
    assert.doesNotMatch(playbackErrorMessage(153), /localhost:3001/);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});


test('mediaControlPayload maps player states for Android and browser media controls', () => {
  const video = { id: 'JGwWNGJdvx8', title: 'Shape of You', author: 'Ed Sheeran' };
  assert.equal(mediaControlPayload({ video: null }), null);
  assert.deepEqual(
    mediaControlPayload({ video, playing: true, hasNext: true, durationSeconds: 263, positionSeconds: 61.5, rate: 1.25 }),
    {
      videoId: 'JGwWNGJdvx8',
      title: 'Shape of You',
      author: 'Ed Sheeran',
      state: 'playing',
      positionMs: 61500,
      durationMs: 263000,
      rate: 1.25,
      hasNext: true,
    },
  );
  assert.equal(mediaControlPayload({ video, buffering: true }).state, 'buffering');
  assert.equal(mediaControlPayload({ video }).state, 'paused');
  assert.deepEqual(
    mediaControlPayload({ video, ended: true, durationSeconds: 100, positionSeconds: 42 }),
    {
      videoId: 'JGwWNGJdvx8',
      title: 'Shape of You',
      author: 'Ed Sheeran',
      state: 'ended',
      positionMs: 100000,
      durationMs: 100000,
      rate: 1,
      hasNext: false,
    },
  );
  assert.equal(mediaControlPayload({ video, durationSeconds: 100, positionSeconds: 250 }).positionMs, 100000);
  assert.equal(mediaControlPayload({ video, positionSeconds: -5, rate: 0 }).positionMs, 0);
  assert.equal(mediaControlPayload({ video: { id: 'abc' } }).title, 'Untitled video');
  assert.equal(mediaControlPayload({ video: { id: 'abc' } }).author, 'Unknown channel');
});
