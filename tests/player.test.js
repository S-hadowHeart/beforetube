import test from 'node:test';
import assert from 'node:assert/strict';
import { playbackErrorMessage } from '../public/js/player.js';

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
