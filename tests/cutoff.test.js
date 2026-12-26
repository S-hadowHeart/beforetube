import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CUTOFF_DATE,
  isValidVideoId,
  normalizeQuery,
  isBeforeCutoff,
  cardFromMeta,
  detailFromMeta,
  PUBLIC_CATEGORIES,
} from '../src/catalog.js';

const baseMeta = (overrides = {}) => ({
  id: 'dQw4w9WgXcQ',
  title: 'Never Gonna Give You Up',
  author: 'Rick Astley',
  channelId: 'UCuAXFkgsw1L7xaCfnd5JJOw',
  views: 1500000000,
  lengthSeconds: 213,
  publishDate: '2009-10-25T00:00:00Z',
  date: '2009-10-25',
  description: 'Official video',
  ...overrides,
});

test('cutoff constant is the exclusive date November 30, 2022', () => {
  assert.equal(CUTOFF_DATE, '2022-11-30');
});

test('November 29 passes and November 30 / later fail', () => {
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-11-29' })), true);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-11-30' })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-12-01' })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2023-01-01' })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2005-04-23' })), true);
});

test('cutoff fails closed for missing, malformed, live, or unavailable metadata', () => {
  assert.equal(isBeforeCutoff(null), false);
  assert.equal(isBeforeCutoff(undefined), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '' })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-11' })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-2-01' })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-11-29', unavailable: true })), false);
  assert.equal(isBeforeCutoff(baseMeta({ date: '2022-11-29', liveNow: true })), false);
});

test('video IDs must be exactly 11 URL-safe characters', () => {
  assert.equal(isValidVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isValidVideoId('a-b_cD12345'), true);
  assert.equal(isValidVideoId('dQw4w9WgXc'), false);
  assert.equal(isValidVideoId('dQw4w9WgXcQQ'), false);
  assert.equal(isValidVideoId('dQw4w9WgXc!'), false);
  assert.equal(isValidVideoId(null), false);
  assert.equal(isValidVideoId(12345678901), false);
});

test('query normalization collapses whitespace and rejects non-strings', () => {
  assert.equal(normalizeQuery('  lofi   hip\nhop  '), 'lofi hip hop');
  assert.equal(normalizeQuery(null), '');
  assert.equal(normalizeQuery(42), '');
});

test('card metadata keeps channelId and truncates long snippets', () => {
  const long = 'word '.repeat(120);
  const card = cardFromMeta(baseMeta({ description: long }));
  assert.equal(card.id, 'dQw4w9WgXcQ');
  assert.equal(card.channelId, 'UCuAXFkgsw1L7xaCfnd5JJOw');
  assert.equal(card.date, '2009-10-25');
  assert.ok(card.snippet.length <= 190);
  assert.ok(card.snippet.endsWith('…'));
  assert.equal(card.description, undefined);
});

test('detail metadata keeps the description and live flag', () => {
  const detail = detailFromMeta(
    baseMeta({ description: 'Line one\nLine two', isLiveContent: true, keywords: ['music'] }),
  );
  assert.equal(detail.description, 'Line one\nLine two');
  assert.equal(detail.liveContent, true);
  assert.deepEqual(detail.keywords, ['music']);
  assert.equal(detail.channelId, 'UCuAXFkgsw1L7xaCfnd5JJOw');
});

test('public categories expose safe id/name/icon pairs only', () => {
  assert.equal(PUBLIC_CATEGORIES.length, 10);
  for (const category of PUBLIC_CATEGORIES) {
    assert.match(category.id, /^[a-z0-9-]+$/);
    assert.ok(category.name);
    assert.ok(category.icon);
    assert.deepEqual(Object.keys(category).sort(), ['icon', 'id', 'name']);
  }
});
