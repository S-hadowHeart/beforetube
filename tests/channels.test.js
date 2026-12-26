import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CUTOFF_DATE,
  CHANNEL_ID_RE,
  isValidChannelId,
  lookupChannel,
  startChannelSearch,
  continueChannelSearch,
} from '../src/channels.js';

const VALID_CHANNEL = 'UCsXVk37bltHxD1rDPwtNM8Q';

test('channels module re-exports the hard cutoff and channel id rule', () => {
  assert.equal(CUTOFF_DATE, '2022-11-30');
  assert.equal(CHANNEL_ID_RE.test(VALID_CHANNEL), true);
  assert.equal(isValidChannelId(VALID_CHANNEL), true);
  assert.equal(isValidChannelId('UC-too-short'), false);
});

test('lookupChannel rejects invalid ids and unknown cursors without network access', async () => {
  assert.deepEqual(await lookupChannel({ channelId: 'not-a-channel' }), { status: 'invalid' });
  assert.deepEqual(await lookupChannel({ channelId: null }), { status: 'invalid' });
  assert.equal(await lookupChannel({ cursor: 'unknown-cursor' }), null);
  assert.equal(await lookupChannel({ channelId: VALID_CHANNEL, cursor: 'unknown-cursor' }), null);
});

test('channel search rejects empty queries and unknown cursors', async () => {
  await assert.rejects(
    () => startChannelSearch('   '),
    (err) => {
      assert.equal(err.code, 'EMPTY_QUERY');
      assert.equal(err.status, 400);
      return true;
    },
  );
  await assert.rejects(
    () => startChannelSearch(null),
    (err) => err.code === 'EMPTY_QUERY',
  );
  assert.equal(await continueChannelSearch('unknown-cursor'), null);
});
