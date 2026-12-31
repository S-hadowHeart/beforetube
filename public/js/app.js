// BeforeTube V2 client: hash router, archive home, live video + channel search,
// channel pages, playlists, local accounts, guest library, and the persistent
// player/miniplayer glue.

import { icon } from './icons.js';
import {
  esc,
  fetchJson,
  errorMessageOf,
  installThumbFallback,
  installAvatarFallback,
  resultsHref,
  channelsHref,
  playlistHref,
  watchHref,
  channelHref,
  avatarHtml,
  fmtDate,
  isValidVideoId,
  isValidChannelId,
} from './utils.js';
import {
  videoCardHtml,
  resultRowHtml,
  channelCardHtml,
  channelAvatarHtml,
  subscribeButtonHtml,
  gridSkeletonHtml,
  resultsSkeletonHtml,
  channelSkeletonHtml,
} from './ui.js';
import {
  statePanelHtml,
  aboutHtml,
  searchLandingHtml,
  notFoundHtml,
  notFoundCategoryHtml,
  authModalHtml,
  saveModalHtml,
  playlistFormModalHtml,
  deletePlaylistModalHtml,
  helpModalHtml,
  installModalHtml,
} from './templates.js';
import { createWatchPage } from './watch.js';
import { createPersistentPlayer } from './player.js';
import { createChannelPage } from './channel.js';
import {
  isAndroidApp,
  hasNativeUpdater,
  createAndroidUpdater,
  appUpdateBodyHtml,
  appUpdateModalHtml,
  patchAppUpdateProgress,
  runUpdateAction,
  shouldNotifyUpdate,
} from './android-update.js';

const FALLBACK_CATEGORIES = [
  { id: 'music', name: 'Music', icon: 'music' },
  { id: 'gaming', name: 'Gaming', icon: 'gamepad' },
  { id: 'movies', name: 'Movies', icon: 'film' },
  { id: 'science', name: 'Science', icon: 'flask' },
  { id: 'learning', name: 'Learning', icon: 'book' },
  { id: 'technology', name: 'Technology', icon: 'cpu' },
  { id: 'cooking', name: 'Cooking', icon: 'utensils' },
  { id: 'comedy', name: 'Comedy', icon: 'smile' },
  { id: 'sports', name: 'Sports', icon: 'trophy' },
  { id: 'history', name: 'History', icon: 'landmark' },
];

const LIB_META = {
  watchLater: {
    title: 'Watch later',
    eyebrow: 'SAVED FOR LATER',
    subtitle: 'Videos you bookmarked to watch — every one date-verified before Nov 30, 2022.',
    emptyIcon: 'bookmark',
    emptyTitle: 'Nothing saved for later yet',
    emptyText:
      'Tap the bookmark on any thumbnail, or use Save on a watch page. Only videos published before Nov 30, 2022 can be saved.',
  },
  liked: {
    title: 'Liked videos',
    eyebrow: 'LIKED IN THE ARCHIVE',
    subtitle: 'Videos you gave a thumbs-up — private to your library.',
    emptyIcon: 'thumbsUp',
    emptyTitle: 'No liked videos yet',
    emptyText:
      'Hit Like on a video and it will show up here. Nothing published on or after Nov 30, 2022 can ever be added.',
  },
  history: {
    title: 'History',
    eyebrow: 'RECENTLY WATCHED',
    subtitle: 'Videos you have opened in archive mode, newest first, with where you left off.',
    emptyIcon: 'history',
    emptyTitle: 'Your history is empty',
    emptyText:
      'Videos you watch will appear here with a resume point. Nothing published on or after Nov 30, 2022 can ever enter it.',
  },
  subscriptions: {
    title: 'Subscriptions',
    eyebrow: 'CHANNELS YOU FOLLOW',
    subtitle:
      'Channel pages are walked from the oldest upload toward today and stop at the first post-cutoff upload.',
    emptyIcon: 'bell',
    emptyTitle: 'No channels followed yet',
    emptyText:
      'Follow a channel from any video, channel page, or channel search result and it will show up here.',
  },
};

const LIB_KINDS = {
  'watch-later': 'watchLater',
  liked: 'liked',
  history: 'history',
  subscriptions: 'subscriptions',
};

const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ALL_PAGE_SIZE = 28;
const ALL_MORE_STEP = 24;
const AUTOPLAY_KEY = 'beforetube.v2.autoplay';
const GUEST_KEYS = {
  watchLater: 'beforetube.v2.watchLater',
  playlists: 'beforetube.v2.playlists',
  liked: 'beforetube.v2.liked',
  history: 'beforetube.v2.history',
  subscriptions: 'beforetube.v2.subscriptions',
};

const $ = (id) => document.getElementById(id);
const main = $('main');
const sidebar = $('sidebar');
const scrim = $('scrim');
const menuBtn = $('menu-btn');
const searchForm = $('search-form');
const searchInput = $('search-input');
const searchClear = $('search-clear');
const toastRoot = $('toast-root');
const accountRoot = $('topbar-account');
const modalRoot = $('modal-root');
const installBtn = $('install-btn');
const IS_ANDROID_APP = isAndroidApp();

let deferredInstallPrompt = null;
let serviceWorkerRegistration = null;
let appUpdater = null;

const state = {
  config: {
    cutoffDate: '2022-11-30',
    cutoffLabel: 'Nov 30, 2022',
    categories: FALLBACK_CATEGORIES,
  },
  route: { name: 'home' },
  user: null,
  lib: emptyLibrary(),
  home: null,
  homeAllLimit: ALL_PAGE_SIZE,
  search: null,
  playlistView: null,
  autoplay: true,
  epoch: 0,
  menuOpen: false,
  modal: null,
  surpriseBusy: false,
  appUpdate: null,
};

let searchSeq = 0;
let toastTimer = null;
let lastModalFocus = null;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function initialOf(name) {
  const clean = String(name || '?').trim();
  const first = Array.from(clean)[0] || '?';
  return first.toUpperCase();
}

function normalizeText(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function normalizeSort(value) {
  return ['relevance', 'views', 'rating'].includes(value) ? value : 'relevance';
}

function normalizeSearchType(value) {
  return value === 'channels' ? 'channels' : 'videos';
}

function toast(message, iconName = 'check') {
  if (!toastRoot) return;
  toastRoot.innerHTML = `<div class="toast">${icon(iconName, 17)}<span>${esc(message)}</span></div>`;
  toastRoot.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastRoot.classList.remove('is-visible');
    toastRoot.innerHTML = '';
  }, 2800);
}

// ---------------------------------------------------------------------------
// Library shape, guest storage, and read helpers
// ---------------------------------------------------------------------------

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable in private modes; keep the in-memory library.
  }
}

function cleanVideoIds(value, max = 500) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const id = typeof raw === 'string' ? raw : '';
    if (!ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

function cleanHistory(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id : '';
    if (!ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    const position = Math.max(0, Number(item.position) || 0);
    const duration = Math.max(0, Number(item.duration) || 0);
    const watchedAt =
      typeof item.watchedAt === 'string' && item.watchedAt
        ? item.watchedAt
        : new Date().toISOString();
    out.push({ id, watchedAt, position, duration });
    if (out.length >= 300) break;
  }
  return out;
}

function cleanSubscriptions(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const channelId = typeof item.channelId === 'string' ? item.channelId : '';
    if (!isValidChannelId(channelId) || seen.has(channelId)) continue;
    seen.add(channelId);
    const title =
      String(item.title || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160) || 'Unknown channel';
    const avatarUrl =
      typeof item.avatarUrl === 'string' && /^https?:\/\//i.test(item.avatarUrl)
        ? item.avatarUrl
        : '';
    const subscribedAt =
      typeof item.subscribedAt === 'string' && item.subscribedAt
        ? item.subscribedAt
        : new Date().toISOString();
    out.push({ channelId, title, avatarUrl, subscribedAt });
    if (out.length >= 200) break;
  }
  return out;
}

function cleanPlaylistName(raw) {
  const name = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (!name) return { error: 'Give the playlist a name.' };
  if (/^watch later$/i.test(name)) {
    return { error: '“Watch later” is reserved for the default playlist.' };
  }
  return { name };
}

function emptyLibrary() {
  return {
    playlists: [{ id: 'watch-later', name: 'Watch later', isDefault: true, videoIds: [] }],
    liked: [],
    history: [],
    subscriptions: [],
  };
}

function normalizeLibrary(lib) {
  const source = lib && typeof lib === 'object' ? lib : {};
  const playlists = [];
  const seenIds = new Set();
  let hasDefault = false;

  for (const raw of Array.isArray(source.playlists) ? source.playlists : []) {
    if (!raw || typeof raw !== 'object') continue;
    const isDefault = raw.isDefault === true || raw.id === 'watch-later';
    if (isDefault) {
      if (hasDefault) continue;
      hasDefault = true;
      seenIds.add('watch-later');
      playlists.push({
        id: 'watch-later',
        name: 'Watch later',
        isDefault: true,
        videoIds: cleanVideoIds(raw.videoIds),
      });
      continue;
    }
    const id =
      typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id) : '';
    if (!id || id === 'watch-later' || seenIds.has(id)) continue;
    const name =
      String(raw.name ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60) || 'Playlist';
    if (/^watch later$/i.test(name)) continue;
    seenIds.add(id);
    playlists.push({
      id,
      name,
      isDefault: false,
      videoIds: cleanVideoIds(raw.videoIds),
    });
  }

  if (!hasDefault) {
    playlists.unshift({
      id: 'watch-later',
      name: 'Watch later',
      isDefault: true,
      videoIds: [],
    });
  } else {
    const index = playlists.findIndex((p) => p.isDefault);
    if (index > 0) playlists.unshift(playlists.splice(index, 1)[0]);
  }

  return {
    playlists,
    liked: cleanVideoIds(source.liked),
    history: cleanHistory(source.history),
    subscriptions: cleanSubscriptions(source.subscriptions),
  };
}

function loadGuestLibrary() {
  const watchLater = readJson(GUEST_KEYS.watchLater, []);
  const rawPlaylists = readJson(GUEST_KEYS.playlists, []);
  const playlists = [{ id: 'watch-later', name: 'Watch later', isDefault: true, videoIds: watchLater }];
  if (Array.isArray(rawPlaylists)) {
    for (const p of rawPlaylists) {
      if (!p || typeof p !== 'object') continue;
      const id = typeof p.id === 'string' && p.id && p.id !== 'watch-later' ? p.id : '';
      const name = String(p.name ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
      if (!id || !name || /^watch later$/i.test(name)) continue;
      playlists.push({ id, name, isDefault: false, videoIds: cleanVideoIds(p.videoIds) });
    }
  }
  state.lib = normalizeLibrary({
    playlists,
    liked: readJson(GUEST_KEYS.liked, []),
    history: readJson(GUEST_KEYS.history, []),
    subscriptions: readJson(GUEST_KEYS.subscriptions, []),
  });
}

function persistGuestLibrary() {
  if (state.user) return;
  writeJson(GUEST_KEYS.watchLater, watchLaterIds());
  writeJson(
    GUEST_KEYS.playlists,
    state.lib.playlists
      .filter((p) => !p.isDefault)
      .map(({ id, name, videoIds }) => ({ id, name, videoIds })),
  );
  writeJson(GUEST_KEYS.liked, state.lib.liked);
  writeJson(GUEST_KEYS.history, state.lib.history);
  writeJson(GUEST_KEYS.subscriptions, state.lib.subscriptions);
}

function clearGuestStorage() {
  for (const key of Object.values(GUEST_KEYS)) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage failures.
    }
  }
}

function exportGuestLibrary() {
  return {
    watchLater: watchLaterIds().slice(0, 500),
    liked: state.lib.liked.slice(0, 500),
    history: state.lib.history.slice(0, 500).map(({ id, watchedAt, position, duration }) => ({
      id,
      watchedAt,
      position,
      duration,
    })),
    subscriptions: state.lib.subscriptions
      .slice(0, 200)
      .map(({ channelId, title, avatarUrl, subscribedAt }) => ({
        channelId,
        title,
        avatarUrl,
        subscribedAt,
      })),
    playlists: state.lib.playlists
      .filter((p) => !p.isDefault)
      .slice(0, 50)
      .map((p) => ({ name: p.name, videoIds: p.videoIds.slice(0, 500) })),
  };
}

function guestHasData(payload = exportGuestLibrary()) {
  return (
    payload.watchLater.length > 0 ||
    payload.liked.length > 0 ||
    payload.history.length > 0 ||
    payload.subscriptions.length > 0 ||
    payload.playlists.length > 0
  );
}

function applyServerLibrary(library) {
  if (!library || typeof library !== 'object') return false;
  state.lib = normalizeLibrary(library);
  return true;
}

// Read helpers -------------------------------------------------------------

function defaultPlaylist() {
  return state.lib.playlists.find((p) => p.isDefault) || state.lib.playlists[0] || null;
}

function watchLaterIds() {
  return defaultPlaylist()?.videoIds || [];
}

function customPlaylists() {
  return state.lib.playlists.filter((p) => !p.isDefault);
}

function findPlaylist(id) {
  return state.lib.playlists.find((p) => p.id === String(id)) || null;
}

function isSaved(id) {
  return Boolean(id) && watchLaterIds().includes(id);
}

function savedToAny(id) {
  return Boolean(id) && state.lib.playlists.some((p) => p.videoIds.includes(id));
}

function isLiked(id) {
  return state.lib.liked.includes(id);
}

function isSubscribed(channelId) {
  return Boolean(channelId) && state.lib.subscriptions.some((s) => s.channelId === channelId);
}

function historyEntry(id) {
  return state.lib.history.find((h) => h.id === id) || null;
}

function getResumePosition(id) {
  const entry = historyEntry(id);
  return entry && entry.position > 10 ? entry.position : 0;
}

function progressFor(id) {
  const entry = historyEntry(id);
  if (!entry || !entry.duration || entry.position <= 0) return 0;
  return Math.min(100, Math.max(0, (entry.position / entry.duration) * 100));
}

// Guest mutations ----------------------------------------------------------

function guestToggleWatchLater(id) {
  const list = watchLaterIds();
  const index = list.indexOf(id);
  if (index >= 0) {
    list.splice(index, 1);
    return false;
  }
  list.unshift(id);
  if (list.length > 500) list.length = 500;
  return true;
}

function guestAddToPlaylist(pid, videoId) {
  const playlist = findPlaylist(pid);
  if (!playlist) return false;
  if (!playlist.videoIds.includes(videoId)) {
    playlist.videoIds.unshift(videoId);
    if (playlist.videoIds.length > 500) playlist.videoIds.length = 500;
  }
  return true;
}

function guestRemoveFromPlaylist(pid, videoId) {
  const playlist = findPlaylist(pid);
  if (!playlist) return false;
  const index = playlist.videoIds.indexOf(videoId);
  if (index >= 0) playlist.videoIds.splice(index, 1);
  return true;
}

function guestCreatePlaylist(rawName) {
  const cleaned = cleanPlaylistName(rawName);
  if (cleaned.error) return { ok: false, error: cleaned.error };
  if (state.lib.playlists.some((p) => p.name.toLowerCase() === cleaned.name.toLowerCase())) {
    return { ok: false, error: 'You already have a playlist with that name.' };
  }
  const id = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  state.lib.playlists.push({ id, name: cleaned.name, isDefault: false, videoIds: [] });
  return { ok: true, playlistId: id };
}

function guestRenamePlaylist(pid, rawName) {
  const playlist = findPlaylist(pid);
  if (!playlist || playlist.isDefault) return { ok: false, error: 'Playlist not found.' };
  const cleaned = cleanPlaylistName(rawName);
  if (cleaned.error) return { ok: false, error: cleaned.error };
  if (
    state.lib.playlists.some(
      (p) => p.id !== playlist.id && p.name.toLowerCase() === cleaned.name.toLowerCase(),
    )
  ) {
    return { ok: false, error: 'You already have a playlist with that name.' };
  }
  playlist.name = cleaned.name;
  return { ok: true };
}

function guestDeletePlaylist(pid) {
  const index = state.lib.playlists.findIndex((p) => p.id === String(pid) && !p.isDefault);
  if (index < 0) return false;
  state.lib.playlists.splice(index, 1);
  return true;
}

// ---------------------------------------------------------------------------
// Server-backed library mutations
// ---------------------------------------------------------------------------

async function serverMutation(
  url,
  { method = 'POST', body, fallback = 'Could not update your library.', toastError = true } = {},
) {
  const payload = body === undefined && method !== 'DELETE' ? {} : body;
  const res = await fetchJson(url, { method, body: payload });
  if (res.ok && res.data?.library) {
    applyServerLibrary(res.data.library);
    return { ok: true, data: res.data };
  }
  if (res.status === 401) {
    handleSessionLost({ openModal: toastError });
    return {
      ok: false,
      error: 'Sign in to use your saved library.',
      code: 'AUTH_REQUIRED',
      status: 401,
    };
  }
  const error = errorMessageOf(res, fallback);
  if (toastError) toast(error, 'alert');
  return { ok: false, error, code: res.data?.error?.code || '', status: res.status };
}

function handleSessionLost({ openModal = true } = {}) {
  if (!state.user) return;
  state.user = null;
  loadGuestLibrary();
  refreshLibraryChrome();
  afterLibraryMutation();
  if (openModal) {
    toast('Your session ended. Sign in again to keep saving to your account.', 'alert');
    openAuthModal('signin');
  } else {
    toast('Your session ended — saving to this browser instead.', 'alert');
  }
}

function refreshLibraryChrome() {
  updateSidebar();
  updateAccountUi();
  syncLibraryButtons();
}

function afterLibraryMutation() {
  if (state.route.name === 'library' || state.route.name === 'playlist') {
    void reloadPreservingScroll();
  }
}

function syncLibraryButtons() {
  document.querySelectorAll('[data-action="toggle-save"][data-id]').forEach((btn) => {
    const id = btn.dataset.id;
    const saved = isSaved(id);
    btn.classList.toggle('is-saved', saved);
    btn.setAttribute('aria-pressed', String(saved));
    const label = saved ? 'Remove from Watch later' : 'Save to Watch later';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  });

  document.querySelectorAll('[data-action="open-save"][data-id]').forEach((btn) => {
    const id = btn.dataset.id;
    const saved = savedToAny(id);
    btn.classList.toggle('is-saved', saved);
    const label = btn.querySelector('.action-btn__label');
    if (label) label.textContent = saved ? 'Saved' : 'Save';
  });

  document.querySelectorAll('[data-action="toggle-like"][data-id]').forEach((btn) => {
    const id = btn.dataset.id;
    const liked = isLiked(id);
    btn.classList.toggle('is-active', liked);
    btn.setAttribute('aria-pressed', String(liked));
    const label = btn.querySelector('.action-btn__label');
    if (label) label.textContent = liked ? 'Liked' : 'Like';
  });

  document.querySelectorAll('[data-action="toggle-subscribe"][data-channel-id]').forEach((btn) => {
    const channelId = btn.dataset.channelId;
    const subscribed = isSubscribed(channelId);
    btn.classList.toggle('is-subscribed', subscribed);
    btn.classList.toggle('btn--primary', !subscribed);
    btn.classList.toggle('btn--ghost', subscribed);
    btn.setAttribute('aria-pressed', String(subscribed));
    const small = btn.classList.contains('btn--small');
    btn.innerHTML = `${icon(subscribed ? 'check' : 'bell', small ? 14 : 15)}<span>${
      subscribed ? 'Following' : 'Follow'
    }</span>`;
  });
}

async function toggleWatchLater(id) {
  if (!isValidVideoId(id)) return;
  const adding = !isSaved(id);
  if (state.user) {
    const res = adding
      ? await serverMutation('/api/playlists/watch-later/items', {
          body: { videoId: id },
          fallback: 'Could not update Watch later.',
        })
      : await serverMutation(`/api/playlists/watch-later/items/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          fallback: 'Could not update Watch later.',
        });
    if (!res.ok) {
      refreshLibraryChrome();
      return;
    }
  } else {
    guestToggleWatchLater(id);
    persistGuestLibrary();
  }
  refreshLibraryChrome();
  toast(adding ? 'Saved to Watch later' : 'Removed from Watch later', adding ? 'bookmark' : 'check');
  afterLibraryMutation();
}

async function toggleLike(id) {
  if (!isValidVideoId(id)) return;
  const liked = !isLiked(id);
  if (state.user) {
    const res = await serverMutation('/api/likes', {
      body: { videoId: id, liked },
      fallback: 'Could not update liked videos.',
    });
    if (!res.ok) {
      refreshLibraryChrome();
      return;
    }
  } else {
    if (liked) state.lib.liked = cleanVideoIds([id, ...state.lib.liked]);
    else state.lib.liked = state.lib.liked.filter((x) => x !== id);
    persistGuestLibrary();
  }
  refreshLibraryChrome();
  toast(liked ? 'Added to Liked videos' : 'Removed from Liked videos', 'thumbsUp');
  afterLibraryMutation();
}

async function toggleSubscribe(el) {
  const channelId = el?.dataset?.channelId || '';
  if (!isValidChannelId(channelId)) return;
  const title =
    String(el.dataset.title || 'Channel')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160) || 'Channel';
  const avatarUrl = el.dataset.avatarUrl || '';
  const subscribing = !isSubscribed(channelId);

  if (state.user) {
    const res = subscribing
      ? await serverMutation('/api/subscriptions', {
          body: { channelId, title, avatarUrl },
          fallback: 'Could not follow that channel.',
        })
      : await serverMutation(`/api/subscriptions/${encodeURIComponent(channelId)}`, {
          method: 'DELETE',
          fallback: 'Could not unfollow that channel.',
        });
    if (!res.ok) {
      refreshLibraryChrome();
      return;
    }
  } else {
    if (subscribing) {
      if (!isSubscribed(channelId)) {
        state.lib.subscriptions.unshift({
          channelId,
          title,
          avatarUrl,
          subscribedAt: new Date().toISOString(),
        });
      }
    } else {
      state.lib.subscriptions = state.lib.subscriptions.filter((s) => s.channelId !== channelId);
    }
    persistGuestLibrary();
  }
  refreshLibraryChrome();
  toast(subscribing ? `Following ${title}` : `Unfollowed ${title}`, subscribing ? 'bell' : 'check');
  afterLibraryMutation();
}

async function addToPlaylist(pid, videoId) {
  if (!findPlaylist(pid) || !isValidVideoId(videoId)) {
    return { ok: false, error: 'Playlist not found.' };
  }
  if (state.user) {
    const res = await serverMutation(`/api/playlists/${encodeURIComponent(pid)}/items`, {
      body: { videoId },
      fallback: 'Could not add that video to the playlist.',
      toastError: false,
    });
    if (!res.ok) return res;
  } else {
    guestAddToPlaylist(pid, videoId);
    persistGuestLibrary();
  }
  return { ok: true };
}

async function removeFromPlaylist(pid, videoId) {
  if (!findPlaylist(pid)) return { ok: false, error: 'Playlist not found.' };
  if (state.user) {
    const res = await serverMutation(
      `/api/playlists/${encodeURIComponent(pid)}/items/${encodeURIComponent(videoId)}`,
      {
        method: 'DELETE',
        fallback: 'Could not remove that video from the playlist.',
        toastError: false,
      },
    );
    if (!res.ok) return res;
  } else {
    guestRemoveFromPlaylist(pid, videoId);
    persistGuestLibrary();
  }
  return { ok: true };
}

async function createPlaylist(rawName) {
  const name = String(rawName ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (state.user) {
    const res = await serverMutation('/api/playlists', {
      body: { name },
      fallback: 'Could not create the playlist.',
      toastError: false,
    });
    if (!res.ok) return res;
    const created = state.lib.playlists.find(
      (p) => !p.isDefault && p.name.toLowerCase() === name.toLowerCase(),
    );
    return { ok: true, playlistId: created ? created.id : null };
  }
  const res = guestCreatePlaylist(name);
  if (res.ok) {
    persistGuestLibrary();
    refreshLibraryChrome();
  }
  return res;
}

async function renamePlaylist(pid, rawName) {
  const playlist = findPlaylist(pid);
  if (!playlist || playlist.isDefault) return { ok: false, error: 'Playlist not found.' };
  if (state.user) {
    const res = await serverMutation(`/api/playlists/${encodeURIComponent(pid)}`, {
      method: 'PATCH',
      body: { name: rawName },
      fallback: 'Could not rename the playlist.',
      toastError: false,
    });
    if (!res.ok) return res;
  } else {
    const res = guestRenamePlaylist(pid, rawName);
    if (!res.ok) return res;
    persistGuestLibrary();
  }
  refreshLibraryChrome();
  return { ok: true };
}

async function deletePlaylist(pid) {
  const playlist = findPlaylist(pid);
  if (!playlist || playlist.isDefault) return { ok: false, error: 'Playlist not found.' };
  if (state.user) {
    const res = await serverMutation(`/api/playlists/${encodeURIComponent(pid)}`, {
      method: 'DELETE',
      fallback: 'Could not delete the playlist.',
      toastError: false,
    });
    if (!res.ok) return res;
  } else {
    guestDeletePlaylist(pid);
    persistGuestLibrary();
  }
  refreshLibraryChrome();
  return { ok: true };
}

async function reorderPlaylist(pid, videoIds) {
  const playlist = findPlaylist(pid);
  if (!playlist) return { ok: false, error: 'Playlist not found.' };
  if (state.user) {
    const res = await serverMutation(`/api/playlists/${encodeURIComponent(pid)}/order`, {
      method: 'PUT',
      body: { videoIds },
      fallback: 'Could not reorder the playlist.',
      toastError: false,
    });
    if (!res.ok) return res;
  } else {
    playlist.videoIds = cleanVideoIds(videoIds);
    persistGuestLibrary();
  }
  return { ok: true };
}

async function clearHistory() {
  if (!state.lib.history.length) return;
  if (state.user) {
    const res = await serverMutation('/api/history', {
      method: 'DELETE',
      fallback: 'Could not clear history.',
    });
    if (!res.ok) return;
  } else {
    state.lib.history = [];
    persistGuestLibrary();
  }
  refreshLibraryChrome();
  toast('History cleared', 'trash');
  afterLibraryMutation();
}

// ---------------------------------------------------------------------------
// History + progress
// ---------------------------------------------------------------------------

async function pushHistoryToServer(body, { background = true } = {}) {
  const res = await fetchJson('/api/history', { method: 'POST', body });
  if (res.ok && res.data?.library) {
    applyServerLibrary(res.data.library);
    return true;
  }
  if (res.status === 401) {
    handleSessionLost({ openModal: !background });
    return false;
  }
  return false;
}

function addToHistory(id) {
  if (!isValidVideoId(id)) return;
  const existing = historyEntry(id);
  const next = {
    id,
    watchedAt: new Date().toISOString(),
    position: existing?.position || 0,
    duration: existing?.duration || 0,
  };
  state.lib.history = [next, ...state.lib.history.filter((h) => h.id !== id)].slice(0, 300);
  if (state.user) {
    void pushHistoryToServer({ videoId: id });
  } else {
    persistGuestLibrary();
  }
  updateSidebar();
  updateAccountUi();
}

function recordProgress(payload) {
  const id = payload?.id;
  if (!isValidVideoId(id)) return;
  const existing = historyEntry(id);
  const duration = Math.max(0, Number(payload.duration) || Number(existing?.duration) || 0);
  let position = Math.max(0, Number(payload.position) || 0);
  if (payload.ended) position = 0;
  if (duration > 0 && position > duration) position = duration;
  const entry = { id, watchedAt: new Date().toISOString(), position, duration };
  state.lib.history = [entry, ...state.lib.history.filter((h) => h.id !== id)].slice(0, 300);
  if (state.user) {
    void pushHistoryToServer({ videoId: id, position: entry.position, duration: entry.duration });
  } else {
    persistGuestLibrary();
  }
}

async function shareVideo(id) {
  if (!isValidVideoId(id)) return;
  const url = new URL(watchHref(id), window.location.href).href;
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied to clipboard', 'share');
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = url;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      toast(ok ? 'Link copied to clipboard' : 'Could not copy the link', ok ? 'share' : 'alert');
    } catch {
      toast('Could not copy the link', 'alert');
    }
  }
}

async function surpriseMe(button) {
  if (state.surpriseBusy) return;
  state.surpriseBusy = true;
  if (button) {
    button.disabled = true;
    button.classList.add('is-loading');
  }
  try {
    const res = await fetchJson('/api/random', { timeout: 30000 });
    const id = res.data?.video?.id;
    if (res.ok && isValidVideoId(id)) {
      navigateTo(watchHref(id));
    } else {
      toast(errorMessageOf(res, 'No random video could be picked right now.'), 'alert');
    }
  } finally {
    state.surpriseBusy = false;
    if (button && button.isConnected) {
      button.disabled = false;
      button.classList.remove('is-loading');
    }
  }
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

function parseRoute() {
  const raw = (location.hash || '#/').replace(/^#\/?/, '');
  const qIndex = raw.indexOf('?');
  const pathPart = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
  const params = new URLSearchParams(queryPart);
  const parts = pathPart
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });

  if (!parts.length) return { name: 'home', params };
  if (parts[0] === 'browse' && parts[1]) return { name: 'browse', category: parts[1], params };
  if (parts[0] === 'results') {
    return {
      name: 'results',
      q: normalizeText(params.get('q') || ''),
      sort: normalizeSort(params.get('sort')),
      type: normalizeSearchType(params.get('type')),
      params,
    };
  }
  if (parts[0] === 'watch') {
    return { name: 'watch', id: params.get('v') || '', params };
  }
  if (parts[0] === 'channel' && parts[1]) {
    return { name: 'channel', id: parts[1], params };
  }
  if (parts[0] === 'playlist' && parts[1]) {
    return { name: 'playlist', id: parts[1], params };
  }
  if (parts[0] === 'library' && parts[1]) {
    const kind = LIB_KINDS[parts[1]];
    if (kind) return { name: 'library', kind, params };
  }
  if (parts[0] === 'about') return { name: 'about', params };
  return { name: 'notFound', params };
}

function navigateTo(href) {
  const target = href.startsWith('#') ? href : `#${href.startsWith('/') ? '' : '/'}${href}`;
  if (location.hash === target) {
    void renderRoute({ scroll: true });
  } else {
    location.hash = target;
  }
}

async function reloadPreservingScroll() {
  const y = window.scrollY;
  await renderRoute({ scroll: false });
  window.scrollTo(0, y);
}

// ---------------------------------------------------------------------------
// Account menu, sidebar, and modal chrome
// ---------------------------------------------------------------------------

function userAvatarHtml(user, size = 30) {
  const name = user?.displayName || user?.username || '?';
  return `<span class="user-avatar" style="--ua-size:${Number(size) || 30}px">${esc(initialOf(name))}</span>`;
}

function appUpdateMenuHtml() {
  if (!IS_ANDROID_APP || !hasNativeUpdater()) return '';
  const u = state.appUpdate;
  const badge =
    u?.updateAvailable && u.latestVersion
      ? `<span class="menu-badge">v${esc(u.latestVersion)}</span>`
      : '';
  return `<button class="menu-item" type="button" role="menuitem" data-action="open-app-update">${icon('refresh', 17)}<span>Update app</span>${badge}</button>`;
}

function accountMenuHtml() {
  const u = state.user;
  const updateItem = appUpdateMenuHtml();
  if (u) {
    return `
    <div class="account-menu" role="menu" aria-label="Account menu">
      <div class="account-menu__head">
        ${userAvatarHtml(u, 40)}
        <div class="account-menu__who">
          <strong>${esc(u.displayName || u.username)}</strong>
          <span>@${esc(u.username)}</span>
        </div>
      </div>
      <div class="account-menu__note">${icon('check', 13)} Local account on this machine</div>
      <a class="menu-item" role="menuitem" href="#/library/watch-later">${icon('clock', 17)}<span>Watch later</span></a>
      <a class="menu-item" role="menuitem" href="#/library/liked">${icon('thumbsUp', 17)}<span>Liked videos</span></a>
      <a class="menu-item" role="menuitem" href="#/library/history">${icon('history', 17)}<span>History</span></a>
      <a class="menu-item" role="menuitem" href="#/library/subscriptions">${icon('bell', 17)}<span>Subscriptions</span></a>
      <div class="account-menu__sep" role="separator"></div>
      ${updateItem}
      <button class="menu-item menu-item--danger" type="button" role="menuitem" data-action="logout">${icon('logOut', 17)}<span>Sign out</span></button>
    </div>`;
  }
  return `
  <div class="account-menu" role="menu" aria-label="Account menu">
    <div class="account-menu__head account-menu__head--guest">
      <span class="user-avatar user-avatar--guest" style="--ua-size:40px">${icon('user', 19)}</span>
      <div class="account-menu__who">
        <strong>Guest mode</strong>
        <span>Saves stay in this browser</span>
      </div>
    </div>
    <button class="menu-item menu-item--primary" type="button" role="menuitem" data-action="open-auth" data-mode="signin">${icon('user', 17)}<span>Sign in</span></button>
    <button class="menu-item" type="button" role="menuitem" data-action="open-auth" data-mode="register">${icon('userPlus', 17)}<span>Create a local account</span></button>
    <div class="account-menu__note">${icon('info', 13)} Guest saves merge into your account when you sign in.</div>
    ${
      updateItem
        ? `<div class="account-menu__sep" role="separator"></div>${updateItem}`
        : ''
    }
  </div>`;
}

function updateAccountUi() {
  if (!accountRoot) return;
  const u = state.user;
  const label = u ? u.displayName || u.username : 'Sign in';
  accountRoot.innerHTML = `
    <div class="account${state.menuOpen ? ' is-open' : ''}">
      <button class="account-btn" type="button" data-action="toggle-account-menu" aria-haspopup="menu" aria-expanded="${state.menuOpen}" aria-label="Account menu">
        ${u ? userAvatarHtml(u, 30) : `<span class="account-btn__icon">${icon('user', 18)}</span>`}
        <span class="account-btn__label">${esc(label)}</span>
      </button>
      ${state.menuOpen ? accountMenuHtml() : ''}
    </div>`;
}

function closeAccountMenu() {
  if (!state.menuOpen) return;
  state.menuOpen = false;
  updateAccountUi();
}

// Installable app (PWA) ------------------------------------------------------

function isStandaloneApp() {
  return (
    IS_ANDROID_APP ||
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    window.navigator.standalone === true
  );
}

function canOfferInstall() {
  return !IS_ANDROID_APP && !isStandaloneApp();
}

function installPlatform() {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) return 'android';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'desktop';
  return 'other';
}

function updateInstallUi() {
  if (!installBtn) return;
  // On iOS there is no beforeinstallprompt, so show the button and teach the
  // Share sheet flow. On Chromium it appears once the browser says we can install.
  const show = canOfferInstall() && (Boolean(deferredInstallPrompt) || installPlatform() === 'ios');
  installBtn.hidden = !show;
}

function setupPwa() {
  if (IS_ANDROID_APP) return;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    updateInstallUi();
    updateSidebar();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallUi();
    updateSidebar();
    toast('BeforeTube installed', 'download');
  });
  try {
    window.matchMedia?.('(display-mode: standalone)')?.addEventListener?.('change', () => {
      updateInstallUi();
      updateSidebar();
    });
  } catch {
    // Older browsers do not accept listeners on MediaQueryList.
  }
  updateInstallUi();
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        serviceWorkerRegistration = registration;
      })
      .catch(() => {
        // The app works fine without offline shell caching.
      });
  }
}

async function promptInstall() {
  closeSidebar();
  closeAccountMenu();
  if (IS_ANDROID_APP || isStandaloneApp()) {
    toast('BeforeTube is already installed', 'check');
    return;
  }
  if (deferredInstallPrompt) {
    const prompt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    updateInstallUi();
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice?.outcome === 'accepted') toast('Installing BeforeTube…', 'download');
      else toast('Install dismissed — you can install any time', 'download');
    } catch {
      toast('Could not open the install prompt', 'alert');
    }
    updateSidebar();
    return;
  }
  state.modal = {
    type: 'install',
    platform: installPlatform(),
    secure: Boolean(window.isSecureContext),
  };
  renderModal();
}

function openAuthModal(mode = 'signin', username = '') {
  if (state.user) return;
  closeAccountMenu();
  state.modal = {
    type: 'auth',
    mode: mode === 'register' ? 'register' : 'signin',
    error: '',
    busy: false,
    username,
  };
  renderModal();
}

function closeModal() {
  if (!state.modal) return;
  state.modal = null;
  renderModal();
}

function renderModal({ focus = '' } = {}) {
  if (!modalRoot) return;
  const m = state.modal;
  document.body.classList.toggle('modal-open', Boolean(m));
  const previous = document.activeElement;
  if (!m) {
    modalRoot.innerHTML = '';
    if (lastModalFocus && lastModalFocus.isConnected) {
      lastModalFocus.focus({ preventScroll: true });
    }
    lastModalFocus = null;
    return;
  }
  if (!modalRoot.contains(previous)) {
    lastModalFocus = previous instanceof HTMLElement ? previous : null;
  }
  const prevId = previous && modalRoot.contains(previous) ? previous.id : '';
  let html = '';
  if (m.type === 'auth') {
    html = authModalHtml({
      mode: m.mode,
      error: m.error,
      busy: m.busy,
      guestHasData: guestHasData(),
      username: m.username || '',
    });
  } else if (m.type === 'save') {
    html = saveModalHtml({
      videoId: m.videoId,
      title: m.title,
      playlists: state.lib.playlists,
      error: m.error,
      newNameError: m.newNameError,
      busy: m.busy,
      isGuest: !state.user,
    });
  } else if (m.type === 'playlist-form') {
    html = playlistFormModalHtml({
      mode: m.mode,
      name: m.name || '',
      error: m.error,
      busy: m.busy,
    });
  } else if (m.type === 'delete-playlist') {
    html = deletePlaylistModalHtml({ name: m.name, error: m.error, busy: m.busy });
  } else if (m.type === 'help') {
    html = helpModalHtml();
  } else if (m.type === 'install') {
    html = installModalHtml({ platform: m.platform, secure: m.secure });
  } else if (m.type === 'app-update') {
    html = appUpdateModalHtml(state.appUpdate || {});
  }
  modalRoot.innerHTML = html;
  const target =
    (focus && modalRoot.querySelector(focus)) ||
    (prevId && modalRoot.querySelector(`#${CSS.escape(prevId)}`)) ||
    modalRoot.querySelector('[data-autofocus]') ||
    modalRoot.querySelector('.modal .btn--primary, .modal .btn, .modal input');
  if (target) {
    target.focus({ preventScroll: true });
    // When renaming, start with the existing name selected so typing replaces it.
    if (m.type === 'playlist-form' && m.mode === 'rename' && target instanceof HTMLInputElement) {
      target.select();
    }
  }
}

function openSaveModal(videoId) {
  if (!isValidVideoId(videoId)) return;
  const current = player.currentVideo?.();
  const domTitle = document.querySelector('.watch-title')?.textContent || '';
  const title = current && current.id === videoId ? current.title : domTitle;
  state.modal = {
    type: 'save',
    videoId,
    title: String(title || '').trim().slice(0, 160),
    error: '',
    newNameError: '',
    busy: false,
  };
  renderModal();
}

function openPlaylistFormModal({ mode = 'create', playlistId = null, name = '' } = {}) {
  closeAccountMenu();
  state.modal = {
    type: 'playlist-form',
    mode: mode === 'rename' ? 'rename' : 'create',
    playlistId,
    name: name || '',
    error: '',
    busy: false,
  };
  renderModal();
}

function openDeletePlaylistModal(playlistId) {
  const playlist = findPlaylist(playlistId);
  if (!playlist || playlist.isDefault) return;
  state.modal = {
    type: 'delete-playlist',
    playlistId: playlist.id,
    name: playlist.name,
    error: '',
    busy: false,
  };
  renderModal();
}

function openHelpModal() {
  closeAccountMenu();
  state.modal = { type: 'help' };
  renderModal();
}

// In-app APK update (Android app only) ---------------------------------------

function sidebarUpdateHtml() {
  if (!IS_ANDROID_APP || !hasNativeUpdater()) return '';
  const u = state.appUpdate || {};
  const version = u.currentVersion ? `v${u.currentVersion}` : '';
  if (u.updateAvailable && u.latestVersion) {
    const downloading = u.state === 'downloading';
    const detail = downloading
      ? `<small data-update-sidebar-progress>Downloading ${u.progress || 0}%…</small>`
      : `<small>In-app update · keeps your library</small>`;
    return `<button class="side-install side-update side-update--ready" type="button" data-action="open-app-update">
      ${icon('download', 16)}<span><strong>${downloading ? `Updating to v${esc(u.latestVersion)}` : `Update to v${esc(u.latestVersion)}`}</strong>${detail}</span>
    </button>`;
  }
  return `<button class="side-install side-update" type="button" data-action="open-app-update">
    ${icon('refresh', 16)}<span><strong>BeforeTube${version ? ` ${esc(version)}` : ''}</strong><small>${u.state === 'checking' ? 'Checking for updates…' : 'Check for app updates'}</small></span>
  </button>`;
}

function openAppUpdateModal() {
  if (!IS_ANDROID_APP || !appUpdater) {
    toast('In-app updates are available in the Android app', 'smartphone');
    return;
  }
  closeAccountMenu();
  closeSidebar();
  state.modal = { type: 'app-update' };
  renderModal();
  appUpdater.sync();
  const current = state.appUpdate || {};
  if (current.state === 'idle' || current.state === 'error') appUpdater.check();
}

function refreshAppUpdateChrome() {
  if (!IS_ANDROID_APP) return;
  updateSidebar();
  updateAccountUi();
}

function applyAppUpdate(next, prev) {
  state.appUpdate = next;
  const chromeChanged =
    !prev ||
    prev.state !== next.state ||
    prev.updateAvailable !== next.updateAvailable ||
    prev.latestVersion !== next.latestVersion ||
    prev.currentVersion !== next.currentVersion;
  if (chromeChanged) refreshAppUpdateChrome();
  if (next.state === 'downloading') {
    const sideProgress = document.querySelector('[data-update-sidebar-progress]');
    if (sideProgress) sideProgress.textContent = `Downloading ${next.progress}%…`;
  }
  if (state.modal?.type !== 'app-update') return;
  const body = document.getElementById('app-update-body');
  if (!body) return;
  const bodyChanged =
    !prev ||
    prev.state !== next.state ||
    prev.message !== next.message ||
    prev.updateAvailable !== next.updateAvailable ||
    prev.latestVersion !== next.latestVersion ||
    prev.currentVersion !== next.currentVersion ||
    prev.canInstall !== next.canInstall ||
    prev.releaseUrl !== next.releaseUrl;
  if (bodyChanged) body.innerHTML = appUpdateBodyHtml(next);
  else if (next.state === 'downloading') patchAppUpdateProgress(body, next);
}

function handleAppUpdateTransition(next, prev) {
  if (!prev || prev.state === next.state) return;
  if (next.state === 'available' && prev.state === 'checking') {
    if (shouldNotifyUpdate(next.latestVersion)) {
      toast(`BeforeTube ${next.latestVersion} is available — tap Update app`, 'download');
    }
  } else if (next.state === 'confirming') {
    toast('Confirm the update in Android’s installer', 'smartphone');
  } else if (next.state === 'installed') {
    toast('BeforeTube updated — reopen the app', 'check');
  }
}

function setupAndroidUpdater() {
  if (!IS_ANDROID_APP || !hasNativeUpdater()) return;
  appUpdater = createAndroidUpdater({
    onUpdate: applyAppUpdate,
    onTransition: handleAppUpdateTransition,
  });
  if (!appUpdater.setup()) {
    appUpdater = null;
    return;
  }
  appUpdater.autoCheck();
}

// Sidebar -------------------------------------------------------------------

function sidebarLinkHtml({ href, iconName, label, active = false, count = 0 }) {
  return `<a class="side-link${active ? ' is-active' : ''}" href="${href}"${active ? ' aria-current="page"' : ''}>
    ${icon(iconName, 19)}<span class="side-link__label">${label}</span>
    ${Number(count) > 0 ? `<span class="side-count">${Number(count)}</span>` : ''}
  </a>`;
}

function sidebarAccountHtml() {
  const u = state.user;
  if (u) {
    return `
    <div class="side-account">
      ${userAvatarHtml(u, 38)}
      <div class="side-account__text">
        <strong title="${esc(u.displayName || u.username)}">${esc(u.displayName || u.username)}</strong>
        <span>@${esc(u.username)} · local account</span>
      </div>
      <button class="side-account__iconbtn" type="button" data-action="logout" aria-label="Sign out" title="Sign out">${icon('logOut', 16)}</button>
    </div>`;
  }
  return `
  <div class="side-account">
    <span class="side-account__guest">${icon('user', 19)}</span>
    <div class="side-account__text">
      <strong>Guest mode</strong>
      <span>Saved in this browser</span>
    </div>
  </div>
  <button class="btn btn--primary btn--small side-account__cta" type="button" data-action="open-auth" data-mode="signin">${icon('user', 15)} Sign in to save across visits</button>`;
}

function sidebarHtml() {
  const r = state.route;
  const cats = state.config.categories
    .map((c) =>
      sidebarLinkHtml({
        href: `#/browse/${encodeURIComponent(c.id)}`,
        iconName: c.icon,
        label: esc(c.name),
        active: r.name === 'browse' && r.category === c.id,
      }),
    )
    .join('');
  const custom = customPlaylists()
    .map((p) =>
      sidebarLinkHtml({
        href: playlistHref(p.id),
        iconName: 'list',
        label: esc(p.name),
        active: r.name === 'playlist' && r.id === p.id,
        count: p.videoIds.length,
      }),
    )
    .join('');

  return `
  <nav class="side-nav" aria-label="Archive navigation">
    ${sidebarAccountHtml()}
    <div class="side-group">
      ${sidebarLinkHtml({ href: '#/', iconName: 'home', label: 'Home', active: r.name === 'home' })}
    </div>
    <div class="side-group">
      <div class="side-heading">Explore</div>
      ${cats}
    </div>
    <div class="side-group">
      <div class="side-heading side-heading--row">
        <span>Your archive</span>
        <button class="side-add" type="button" data-action="new-playlist" aria-label="Create a playlist" title="Create a playlist">${icon('plus', 15)}</button>
      </div>
      ${sidebarLinkHtml({ href: '#/library/watch-later', iconName: 'clock', label: 'Watch later', active: r.name === 'library' && r.kind === 'watchLater', count: watchLaterIds().length })}
      ${sidebarLinkHtml({ href: '#/library/liked', iconName: 'thumbsUp', label: 'Liked videos', active: r.name === 'library' && r.kind === 'liked', count: state.lib.liked.length })}
      ${sidebarLinkHtml({ href: '#/library/history', iconName: 'history', label: 'History', active: r.name === 'library' && r.kind === 'history', count: state.lib.history.length })}
      ${sidebarLinkHtml({ href: '#/library/subscriptions', iconName: 'bell', label: 'Subscriptions', active: r.name === 'library' && r.kind === 'subscriptions', count: state.lib.subscriptions.length })}
      <div class="side-subhead">Playlists</div>
      ${custom || `<p class="side-empty">No custom playlists yet. Tap + to make one.</p>`}
    </div>
    <div class="side-group">
      ${sidebarLinkHtml({ href: '#/about', iconName: 'info', label: 'About the cutoff', active: r.name === 'about' })}
    </div>
    <div class="side-foot">
      ${sidebarUpdateHtml()}
      ${
        canOfferInstall()
          ? `<button class="side-install" type="button" data-action="install-app">${icon('download', 16)}<span><strong>Install app</strong><small>Full-screen, works offline</small></span></button>`
          : ''
      }
      <div class="side-cutoff">${icon('lock', 13)} <span>Hard cutoff</span> <strong>Nov 30, 2022</strong></div>
      <p>Independent archive viewer.<br>Not affiliated with YouTube.</p>
      <div class="side-links">
        <a href="/about">Project</a><span aria-hidden="true">·</span><a href="/android">Android app</a><span aria-hidden="true">·</span><a href="/privacy">Privacy</a>
      </div>
    </div>
  </nav>`;
}

function updateSidebar() {
  if (!sidebar) return;
  const top = sidebar.scrollTop;
  sidebar.innerHTML = sidebarHtml();
  sidebar.scrollTop = top;
}

function setSidebarOpen(open) {
  document.body.classList.toggle('nav-open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  scrim.hidden = !open;
  if (open) {
    const first = sidebar.querySelector('.side-link');
    if (first) first.focus({ preventScroll: true });
  }
}

function closeSidebar() {
  if (document.body.classList.contains('nav-open')) {
    setSidebarOpen(false);
    menuBtn.focus({ preventScroll: true });
  }
}

function updateSearchClear() {
  searchClear.hidden = !searchInput.value;
}

function syncSearchInput() {
  searchInput.value = state.route.name === 'results' && state.route.q ? state.route.q : '';
  updateSearchClear();
}

// ---------------------------------------------------------------------------
// Home / category browsing
// ---------------------------------------------------------------------------

function chipsHtml(activeCategoryId) {
  const chips = state.config.categories
    .map(
      (c) =>
        `<a class="chip${activeCategoryId === c.id ? ' is-active' : ''}" href="#/browse/${encodeURIComponent(c.id)}"${
          activeCategoryId === c.id ? ' aria-current="page"' : ''
        }>${icon(c.icon, 15)}<span>${esc(c.name)}</span></a>`,
    )
    .join('');
  return `<nav class="chips" aria-label="Browse categories">
    <a class="chip${activeCategoryId ? '' : ' is-active'}" href="#/"${!activeCategoryId ? ' aria-current="page"' : ''}>${icon('sparkles', 15)}<span>All</span></a>
    ${chips}
  </nav>`;
}

function heroHtml() {
  return `
  <section class="hero">
    <div class="hero__copy">
      <div class="hero__eyebrow">${icon('sparkles', 15)} TIME CAPSULE MODE</div>
      <h1 class="hero__title">YouTube, right before <span>November 30, 2022.</span></h1>
      <p class="hero__text">Search anything. Every video is checked against a hard cutoff in real time — if it was published on or after Nov 30, 2022, it never shows up. Open a channel page or switch to the Channels tab to browse creators’ pre-cutoff archives.</p>
      <div class="hero__actions">
        <a class="btn btn--light" href="${resultsHref('lofi hip hop', 'relevance')}">${icon('search', 17)} Try “lofi hip hop”</a>
        <button class="btn btn--ghost" type="button" data-action="surprise">${icon('shuffle', 17)} Surprise me</button>
        <a class="btn btn--ghost" href="#/about">How the cutoff works ${icon('arrowRight', 16)}</a>
      </div>
    </div>
    <div class="hero__art" aria-hidden="true">
      <div class="stamp">
        <div class="stamp__top"><span>HARD CUTOFF</span>${icon('lock', 15)}</div>
        <div class="stamp__date">NOV 30</div>
        <div class="stamp__year">2022</div>
        <div class="stamp__line"></div>
        <div class="stamp__bottom">Nothing published on or after this date gets through.</div>
      </div>
    </div>
  </section>`;
}

function categoryHeadHtml(cat, count) {
  return `
  <div class="page-head">
    <div>
      <div class="eyebrow">${icon(cat.icon, 14)} ARCHIVE CATEGORY</div>
      <h1 class="page-title">${esc(cat.name)} <span class="text-muted">before the cutoff</span></h1>
      <p class="page-sub">The most-watched ${esc(cat.name.toLowerCase())} videos published before Nov 30, 2022.</p>
    </div>
    ${count === null ? '' : `<span class="count-pill">${count} video${count === 1 ? '' : 's'}</span>`}
  </div>`;
}

function homeSkeletonHtml(categoryId) {
  const cat = categoryId ? state.config.categories.find((c) => c.id === categoryId) : null;
  if (categoryId) {
    return `<div class="page home-page">
      ${cat ? categoryHeadHtml(cat, null) : ''}
      ${chipsHtml(categoryId)}
      <div class="video-grid">${gridSkeletonHtml(8)}</div>
    </div>`;
  }
  return `<div class="page home-page">
    ${heroHtml()}
    ${chipsHtml(null)}
    <div class="section-head">
      <div>
        <div class="eyebrow">CURATED FOR THE ARCHIVE</div>
        <h2 class="section-title">Popular before the cutoff</h2>
        <p class="section-sub">Loading the most-watched picks from before Nov 30, 2022…</p>
      </div>
    </div>
    <div class="video-grid">${gridSkeletonHtml(8)}</div>
  </div>`;
}

function homeViewHtml(categoryId) {
  const data = state.home;
  const cat = categoryId ? data.categories.find((c) => c.id === categoryId) : null;
  if (categoryId && !cat) return notFoundCategoryHtml();

  const list = cat ? cat.videos : data.all.slice(0, state.homeAllLimit);
  const count = cat ? cat.videos.length : data.all.length;

  const grid = list.length
    ? `<div class="video-grid">${list
        .map((v) => videoCardHtml(v, { saved: isSaved(v.id), progress: progressFor(v.id) }))
        .join('')}</div>`
    : statePanelHtml({
        iconName: 'archive',
        eyebrow: 'EMPTY SHELF',
        title: 'No picks here yet.',
        text: 'This corner of the archive is empty right now. Try another category, search for something, or let BeforeTube pick a random verified video.',
        actions: `<button class="btn btn--primary" type="button" data-action="surprise">${icon('shuffle', 17)} Surprise me</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Back to home</a>`,
      });

  let footer = '';
  if (!cat && list.length) {
    const remaining = data.all.length - list.length;
    footer =
      remaining > 0
        ? `<div class="load-more-wrap"><button class="btn btn--outline" type="button" data-action="load-more-home">Show more <span class="btn__count">${remaining} left</span></button></div>`
        : `<div class="end-note">${icon('check', 15)} That’s every pick in the current home feed</div>`;
  }

  if (cat) {
    return `<div class="page home-page">
      ${categoryHeadHtml(cat, count)}
      ${chipsHtml(categoryId)}
      ${grid}
      ${
        list.length
          ? `<div class="end-note">${icon('check', 15)} All ${count} ${esc(cat.name.toLowerCase())} picks were published before Nov 30, 2022</div>`
          : ''
      }
    </div>`;
  }

  return `<div class="page home-page">
    ${heroHtml()}
    ${chipsHtml(null)}
    <div class="section-head">
      <div>
        <div class="eyebrow">CURATED FOR THE ARCHIVE</div>
        <h2 class="section-title">Popular before the cutoff</h2>
        <p class="section-sub">Most-watched picks from every corner of YouTube — all published before Nov 30, 2022. Search above or try the Channels tab for creators.</p>
      </div>
      <span class="count-pill">${count} videos</span>
    </div>
    ${grid}
    ${footer}
  </div>`;
}

async function renderHome(epoch, categoryId) {
  main.innerHTML = homeSkeletonHtml(categoryId);

  if (!state.home) {
    const res = await fetchJson('/api/home');
    if (epoch !== state.epoch) return;
    if (!res.ok || !res.data || !Array.isArray(res.data.categories) || !Array.isArray(res.data.all)) {
      main.innerHTML = `<div class="page">${statePanelHtml({
        iconName: 'alert',
        tone: 'danger',
        eyebrow: 'FEED UNAVAILABLE',
        title: 'The archive feed could not be loaded.',
        text: esc(errorMessageOf(res, 'The server did not return the home feed. Please try again.')),
        actions: `<button class="btn btn--primary" type="button" data-action="retry-home">${icon('refresh', 17)} Try again</button><a class="btn btn--ghost" href="#/about">${icon('info', 17)} About the cutoff</a>`,
      })}</div>`;
      return;
    }
    state.home = res.data;
    state.homeAllLimit = ALL_PAGE_SIZE;
  }

  if (epoch !== state.epoch) return;
  main.innerHTML = homeViewHtml(categoryId);
  syncLibraryButtons();
}

function loadMoreHome() {
  if (state.route.name !== 'home' || !state.home) return;
  const y = window.scrollY;
  state.homeAllLimit += ALL_MORE_STEP;
  main.innerHTML = homeViewHtml(null);
  window.scrollTo(0, y);
}

// ---------------------------------------------------------------------------
// Search results: Videos tab (live search) and Channels tab (live channel search)
// ---------------------------------------------------------------------------

function sortControlsHtml(S) {
  const opts = [
    ['relevance', 'Relevance'],
    ['views', 'View count'],
    ['rating', 'Rating'],
  ];
  return `<div class="sort-group" role="group" aria-label="Sort results">
    <span class="sort-label">Sort by</span>
    ${opts
      .map(
        ([id, label]) =>
          `<a class="sort-chip${S.sort === id ? ' is-active' : ''}" href="${resultsHref(S.q, id)}"${
            S.sort === id ? ' aria-current="true"' : ''
          }>${label}</a>`,
      )
      .join('')}
  </div>`;
}

function searchTabsHtml(S) {
  const videos = S.type !== 'channels';
  return `<nav class="search-tabs" aria-label="Search type">
    <a class="search-tab${videos ? ' is-active' : ''}" href="${resultsHref(S.q, S.sort)}"${videos ? ' aria-current="page"' : ''}>${icon('play', 15)}<span>Videos</span></a>
    <a class="search-tab${!videos ? ' is-active' : ''}" href="${channelsHref(S.q)}"${!videos ? ' aria-current="page"' : ''}>${icon('user', 15)}<span>Channels</span></a>
  </nav>`;
}

function searchStatsLine(S) {
  if (S.loading) {
    return S.type === 'channels'
      ? 'Searching YouTube for channels…'
      : 'Searching YouTube and date-checking every candidate…';
  }
  if (S.error) return S.type === 'channels' ? 'The channel search did not finish.' : 'The search did not finish.';
  if (S.type === 'channels') {
    const checked = Number(S.stats?.checked) || 0;
    if (!S.items.length) return `No channels found. Checked ${checked} channel result${checked === 1 ? '' : 's'}.`;
    return `${S.items.length} channel${S.items.length === 1 ? '' : 's'} shown · ${checked} channel result${checked === 1 ? '' : 's'} checked · archives date-verified when opened`;
  }
  const scanned = Number(S.stats?.scanned) || 0;
  const filtered = Number(S.stats?.filtered) || 0;
  if (!S.items.length) {
    return `No pre-cutoff matches found. Checked ${scanned} candidate${scanned === 1 ? '' : 's'}.`;
  }
  return `${S.items.length} result${S.items.length === 1 ? '' : 's'} shown · ${scanned} candidate${scanned === 1 ? '' : 's'} checked · ${filtered} newer or unverifiable video${filtered === 1 ? '' : 's'} filtered out`;
}

function filterRowHtml(S) {
  const cutoffChip = `<span class="filter-chip">${icon('lock', 14)} Published before Nov 30, 2022</span>`;
  if (S.type === 'channels') {
    return `<div class="filter-row">
      ${cutoffChip}
      <span class="filter-note">${icon('info', 14)} Channel pages walk uploads oldest → newest and stop at the cutoff</span>
    </div>`;
  }
  return `<div class="filter-row">${cutoffChip}${sortControlsHtml(S)}</div>`;
}

function emptySearchHtml(S) {
  return statePanelHtml({
    iconName: 'hourglass',
    eyebrow: 'NOTHING BEFORE THE CUTOFF',
    title: `No pre-cutoff matches for “${esc(S.q)}”`,
    text: `BeforeTube checked ${Number(S.stats?.scanned) || 0} candidates and every one was published on or after Nov 30, 2022, or its date could not be verified. Try broader words, add a year, switch to the Channels tab, or look at the most-viewed matches instead.`,
    actions: `
      ${S.sort !== 'views' ? `<a class="btn btn--primary" href="${resultsHref(S.q, 'views')}">${icon('compass', 17)} Try sorting by view count</a>` : ''}
      <a class="btn btn--ghost" href="${channelsHref(S.q)}">${icon('user', 17)} Search channels instead</a>
      <button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Try different words</button>
    `,
    footnote: `${icon('lock', 14)} Nothing published on or after Nov 30, 2022 is ever shown, even as a fallback.`,
  });
}

function emptyChannelSearchHtml(S) {
  return statePanelHtml({
    iconName: 'user',
    eyebrow: 'NO CHANNELS FOUND',
    title: `No channels for “${esc(S.q)}”`,
    text: 'YouTube returned no channel pages for those words. Try a different spelling or a creator’s name, or switch back to the Videos tab to search uploads.',
    actions: `
      <a class="btn btn--primary" href="${resultsHref(S.q, 'relevance')}">${icon('play', 17)} Search videos instead</a>
      <button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Try different words</button>
    `,
    footnote: `${icon('lock', 14)} Channel pages only list uploads verified before Nov 30, 2022.`,
  });
}

function searchFooterHtml(S) {
  const channels = S.type === 'channels';
  if (S.loadingMore) {
    return `<div class="load-more-wrap"><button class="btn btn--outline" type="button" disabled><span class="spinner" aria-hidden="true"></span> ${
      channels ? 'Checking more channels…' : 'Checking more candidates…'
    }</button></div>`;
  }
  if (S.moreError) {
    return `<div class="inline-error">
      ${icon('alert', 18)}
      <p>${esc(S.moreError)}</p>
      ${
        S.expired
          ? `<button class="btn btn--small btn--primary" type="button" data-action="restart-search">Start a new search</button>`
          : `<button class="btn btn--small btn--light" type="button" data-action="load-more-search">${icon('refresh', 15)} Try again</button>`
      }
    </div>`;
  }
  if (S.nextCursor) {
    return `<div class="load-more-wrap"><button class="btn btn--outline" type="button" data-action="load-more-search">Show more${
      channels ? ' channels' : ''
    } ${icon('chevronDown', 16)}</button></div>`;
  }
  if (S.items.length) {
    return `<div class="end-note">${icon('check', 15)} ${
      channels
        ? 'You’ve reached the end of these channel results'
        : 'You’ve reached the end of the pre-Nov 30, 2022 results'
    }</div>`;
  }
  return '';
}

function searchShellHtml(S, { skeleton = false } = {}) {
  const channels = S.type === 'channels';
  let body;
  if (skeleton) {
    body = channels
      ? `<div class="channel-list" aria-hidden="true">${channelSkeletonHtml(5)}</div>`
      : `<div class="results-list" aria-hidden="true">${resultsSkeletonHtml(6)}</div>`;
  } else if (S.error) {
    body = statePanelHtml({
      iconName: 'alert',
      tone: 'danger',
      eyebrow: channels ? 'CHANNEL SEARCH INTERRUPTED' : 'SEARCH INTERRUPTED',
      title: channels ? 'Channel search is taking a break.' : 'Search is taking a break.',
      text: esc(S.error),
      actions: `<button class="btn btn--primary" type="button" data-action="retry-route">${icon('refresh', 17)} Try again</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Back to home</a>`,
    });
  } else if (!S.items.length) {
    body = channels ? emptyChannelSearchHtml(S) : emptySearchHtml(S);
  } else if (channels) {
    body = `<div class="channel-list">${S.items
      .map((ch) => channelCardHtml(ch, { subscribed: isSubscribed(ch.id) }))
      .join('')}</div>${searchFooterHtml(S)}`;
  } else {
    body = `<div class="results-list">${S.items
      .map((v) => resultRowHtml(v, { saved: isSaved(v.id) }))
      .join('')}</div>${searchFooterHtml(S)}`;
  }

  return `<div class="page results-page">
    <header class="results-head">
      <div class="eyebrow">${icon('search', 14)} ${channels ? 'CHANNEL SEARCH · VERIFIED ON OPEN' : 'SEARCH · DATE-VERIFIED'}</div>
      <h1 class="page-title results-title">${channels ? 'Channels matching' : 'Results for'} <span class="query-text">“${esc(S.q)}”</span></h1>
      <p class="page-sub" id="search-stats">${esc(searchStatsLine(S))}</p>
      ${searchTabsHtml(S)}
      ${filterRowHtml(S)}
    </header>
    ${body}
  </div>`;
}

async function renderResults(epoch, route) {
  const q = normalizeText(route.q);
  const sort = normalizeSort(route.sort);
  const type = normalizeSearchType(route.type);
  if (!q) {
    searchSeq += 1;
    state.search = null;
    document.title = 'Search — BeforeTube';
    main.innerHTML = searchLandingHtml();
    return;
  }

  const seq = ++searchSeq;
  const S = {
    type,
    q,
    sort,
    items: [],
    nextCursor: null,
    loading: true,
    loadingMore: false,
    error: null,
    moreError: null,
    expired: false,
    stats: type === 'channels' ? { checked: 0 } : { scanned: 0, filtered: 0, found: 0 },
  };
  state.search = S;
  document.title = type === 'channels' ? `Channels matching “${q}” — BeforeTube` : `“${q}” — BeforeTube`;
  main.innerHTML = searchShellHtml(S, { skeleton: true });

  const params =
    type === 'channels' ? new URLSearchParams({ q }) : new URLSearchParams({ q, sort });
  const url = `${type === 'channels' ? '/api/search/channels' : '/api/search'}?${params.toString()}`;
  const res = await fetchJson(url);
  if (seq !== searchSeq || epoch !== state.epoch) return;

  S.loading = false;
  if (!res.ok) {
    S.error = errorMessageOf(
      res,
      type === 'channels'
        ? 'Channel search could not be completed. Please try again.'
        : 'Search could not be completed. Please try again.',
    );
    main.innerHTML = searchShellHtml(S);
    return;
  }
  S.items =
    type === 'channels'
      ? Array.isArray(res.data?.channels)
        ? res.data.channels
        : []
      : Array.isArray(res.data?.videos)
        ? res.data.videos
        : [];
  S.nextCursor = res.data?.nextCursor || null;
  S.stats = res.data?.stats || S.stats;
  main.innerHTML = searchShellHtml(S);
  syncLibraryButtons();
}

function replaceSearchView() {
  const S = state.search;
  if (!S) return;
  const y = window.scrollY;
  main.innerHTML = searchShellHtml(S);
  syncLibraryButtons();
  window.scrollTo(0, y);
}

async function loadMoreSearch() {
  const S = state.search;
  if (!S || S.loading || S.loadingMore || !S.nextCursor) return;
  const seq = searchSeq;
  const epoch = state.epoch;
  const channels = S.type === 'channels';
  S.loadingMore = true;
  S.moreError = null;
  S.expired = false;
  replaceSearchView();

  const res = await fetchJson(
    `${channels ? '/api/search/channels' : '/api/search'}?cursor=${encodeURIComponent(S.nextCursor)}`,
  );
  if (seq !== searchSeq || epoch !== state.epoch) return;
  S.loadingMore = false;

  if (!res.ok) {
    const code = res.data?.error?.code;
    if (res.status === 410 || code === 'SEARCH_EXPIRED') {
      S.expired = true;
      S.nextCursor = null;
      S.moreError =
        res.data?.error?.message ||
        (channels
          ? 'This channel search expired. Start a new search.'
          : 'This search session expired. Start it again.');
    } else {
      S.moreError = errorMessageOf(
        res,
        channels
          ? 'Could not load more channels. Please try again.'
          : 'Could not load more results. Please try again.',
      );
    }
    replaceSearchView();
    return;
  }

  const incoming = Array.isArray(channels ? res.data?.channels : res.data?.videos)
    ? channels
      ? res.data.channels
      : res.data.videos
    : [];
  const seen = new Set(S.items.map((item) => item.id));
  for (const item of incoming) {
    if (item?.id && !seen.has(item.id)) {
      seen.add(item.id);
      S.items.push(item);
    }
  }
  S.nextCursor = res.data?.nextCursor || null;
  S.stats = res.data?.stats || S.stats;
  replaceSearchView();
}

// ---------------------------------------------------------------------------
// Library: Watch later, Liked, History, Subscriptions
// ---------------------------------------------------------------------------

function libraryHeadHtml(kind, count) {
  const meta = LIB_META[kind];
  const hasHistory = kind === 'history' && state.lib.history.length > 0;
  return `
  <div class="library-head">
    <div>
      <div class="eyebrow">${icon('archive', 14)} ${meta.eyebrow}</div>
      <h1 class="page-title">${meta.title}</h1>
      <p class="page-sub">${meta.subtitle}</p>
    </div>
    <div class="library-head__side">
      ${hasHistory ? `<button class="btn btn--ghost btn--danger" type="button" data-action="clear-history">${icon('trash', 16)} Clear history</button>` : ''}
      ${count === null ? '' : `<span class="count-pill">${count} ${kind === 'subscriptions' ? `channel${count === 1 ? '' : 's'}` : `video${count === 1 ? '' : 's'}`}</span>`}
    </div>
  </div>`;
}

function libraryNoteHtml(kind) {
  if (kind === 'subscriptions') return '';
  if (state.user) {
    return `<p class="library-note">${icon('check', 15)} Saved to your local account on this machine. Every listed video is verified as published before Nov 30, 2022.</p>`;
  }
  return `<p class="library-note">${icon('info', 15)} Guest library — saved only in this browser. <button class="link-btn" type="button" data-action="open-auth" data-mode="signin">Sign in</button> to keep it under an account and merge these saves.</p>`;
}

function libraryIdsFor(kind) {
  if (kind === 'watchLater') return watchLaterIds();
  if (kind === 'liked') return state.lib.liked;
  if (kind === 'history') return state.lib.history.map((h) => h.id);
  return [];
}

function orderVideos(videos, ids) {
  const map = new Map();
  for (const v of videos) {
    if (v && v.id) map.set(v.id, v);
  }
  const out = [];
  for (const id of ids) {
    const v = map.get(id);
    if (v) {
      out.push(v);
      map.delete(id);
    }
  }
  return out;
}

function librarySkeletonHtml(kind) {
  return `<div class="page library-page">
    ${libraryHeadHtml(kind, null)}
    <div class="video-grid">${gridSkeletonHtml(6)}</div>
  </div>`;
}

function libraryEmptyHtml(kind, hadIds) {
  const meta = LIB_META[kind];
  return statePanelHtml({
    iconName: hadIds ? 'hourglass' : meta.emptyIcon,
    eyebrow: hadIds ? 'NOT VERIFIABLE RIGHT NOW' : 'NOTHING HERE YET',
    title: hadIds ? 'Those saved videos could not be verified before the cutoff.' : meta.emptyTitle,
    text: hadIds
      ? 'Every saved video failed the date check or could not be reached, so nothing was listed. Nothing published on or after Nov 30, 2022 ever appears.'
      : meta.emptyText,
    actions: `
      <a class="btn btn--primary" href="#/">${icon('play', 17)} Explore the archive</a>
      <button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Search the archive</button>`,
    footnote: `${icon('lock', 14)} Nothing published on or after Nov 30, 2022 is ever listed.`,
  });
}

function libraryViewHtml(kind, videos, hadIds = false) {
  const head = libraryHeadHtml(kind, videos.length);
  if (!videos.length) {
    return `<div class="page library-page">${head}${libraryEmptyHtml(kind, hadIds)}</div>`;
  }
  const grid = videos
    .map((v) =>
      videoCardHtml(v, {
        saved: isSaved(v.id),
        progress: kind === 'history' || progressFor(v.id) > 0 ? progressFor(v.id) : 0,
      }),
    )
    .join('');
  return `<div class="page library-page">
    ${head}
    <div class="video-grid">${grid}</div>
    ${kind === 'history' ? `<p class="library-note">${icon('info', 15)} Progress bars show where you left off. Open a video to resume from that point.</p>` : ''}
    ${libraryNoteHtml(kind)}
  </div>`;
}

async function renderLibrary(epoch, route) {
  const kind = route.kind;
  document.title = `${LIB_META[kind].title} — BeforeTube`;
  if (kind === 'subscriptions') {
    main.innerHTML = subscriptionsViewHtml();
    syncLibraryButtons();
    return;
  }

  const ids = libraryIdsFor(kind);
  if (!ids.length) {
    main.innerHTML = libraryViewHtml(kind, [], false);
    return;
  }
  main.innerHTML = librarySkeletonHtml(kind);
  const requested = ids.slice(0, 100);
  const res = await fetchJson(`/api/videos?ids=${encodeURIComponent(requested.join(','))}`);
  if (epoch !== state.epoch) return;
  if (!res.ok) {
    main.innerHTML = `<div class="page library-page">
      ${libraryHeadHtml(kind, null)}
      ${statePanelHtml({
        iconName: 'alert',
        tone: 'danger',
        eyebrow: 'COULD NOT LOAD',
        title: 'Your list could not be checked right now.',
        text: esc(errorMessageOf(res, 'The server did not respond. Please try again.')),
        actions: `<button class="btn btn--primary" type="button" data-action="retry-route">${icon('refresh', 17)} Try again</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Home</a>`,
      })}
    </div>`;
    return;
  }
  const videos = orderVideos(Array.isArray(res.data?.videos) ? res.data.videos : [], requested);
  main.innerHTML = libraryViewHtml(kind, videos, true);
  syncLibraryButtons();
}

function subscriptionsViewHtml() {
  const meta = LIB_META.subscriptions;
  const subs = state.lib.subscriptions;
  const head = libraryHeadHtml('subscriptions', subs.length);
  if (!subs.length) {
    return `<div class="page library-page subscriptions-page">
      ${head}
      ${statePanelHtml({
        iconName: meta.emptyIcon,
        eyebrow: 'NOTHING HERE YET',
        title: meta.emptyTitle,
        text: meta.emptyText,
        actions: `<button class="btn btn--primary" type="button" data-action="focus-search">${icon('search', 17)} Search for a channel</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Home</a>`,
        footnote: `${icon('info', 14)} Tip: search for a creator, then switch to the Channels tab to open channel archives.`,
      })}
    </div>`;
  }
  const rows = subs
    .map((sub) => {
      const followedDate = fmtDate(String(sub.subscribedAt || '').slice(0, 10));
      return `
      <article class="sub-row" data-channel-id="${esc(sub.channelId)}">
        <a class="sub-row__main" href="${channelHref(sub.channelId)}">
          ${channelAvatarHtml({ title: sub.title, avatarUrl: sub.avatarUrl }, 64)}
          <span class="sub-row__text">
            <strong>${esc(sub.title)}</strong>
            <span class="sub-row__meta">${followedDate ? `Followed ${esc(followedDate)} · ` : ''}Archive walks uploads oldest → newest</span>
          </span>
        </a>
        <div class="sub-row__actions">
          ${subscribeButtonHtml({ channelId: sub.channelId, title: sub.title, avatarUrl: sub.avatarUrl }, true, { small: true })}
          <a class="btn btn--small btn--ghost" href="${channelHref(sub.channelId)}">Open channel ${icon('arrowRight', 14)}</a>
        </div>
      </article>`;
    })
    .join('');
  return `<div class="page library-page subscriptions-page">
    ${head}
    <div class="sub-list">${rows}</div>
    <p class="library-note">${icon('info', 15)} Following a channel adds a shortcut here. Its channel page shows only uploads verified before Nov 30, 2022 and stops at the first newer upload.</p>
  </div>`;
}

// ---------------------------------------------------------------------------
// Playlist page
// ---------------------------------------------------------------------------

let playlistFirstVideoId = '';

function playlistHeadHtml(playlist, count) {
  const isDefault = playlist.isDefault;
  return `
  <div class="library-head playlist-head">
    <div>
      <div class="eyebrow">${icon(isDefault ? 'clock' : 'list', 14)} ${isDefault ? 'DEFAULT PLAYLIST' : 'YOUR PLAYLIST'}</div>
      <h1 class="page-title">${esc(playlist.name)}</h1>
      <p class="page-sub">${
        isDefault
          ? 'Everything you bookmarked for later. Only verified videos published before Nov 30, 2022 appear here.'
          : 'A custom playlist in your library. Use the arrows to reorder, or remove videos you no longer want here.'
      }</p>
    </div>
    <div class="library-head__side playlist-head__side">
      <span class="count-pill">${count === null ? 'checking…' : `${count} video${count === 1 ? '' : 's'}`}</span>
      <div class="playlist-actions">
        ${
          count
            ? `<button class="btn btn--primary btn--small" type="button" data-action="playlist-play" data-id="${esc(playlist.id)}">${icon('play', 15)} Play all</button>`
            : ''
        }
        ${
          isDefault
            ? ''
            : `<button class="btn btn--ghost btn--small" type="button" data-action="rename-playlist" data-id="${esc(playlist.id)}">${icon('edit', 15)} Rename</button>
               <button class="btn btn--ghost btn--small btn--danger" type="button" data-action="delete-playlist" data-id="${esc(playlist.id)}">${icon('trash', 15)} Delete</button>`
        }
      </div>
    </div>
  </div>`;
}

function playlistMissingHtml() {
  return `<div class="page">${statePanelHtml({
    iconName: 'list',
    eyebrow: 'PLAYLIST NOT FOUND',
    title: 'That playlist is not in your library.',
    text: state.user
      ? 'It may have been deleted, or it belongs to a different account or browser.'
      : 'It may have been deleted. Guest playlists live only in this browser; sign in to keep playlists under an account.',
    actions: `
      <a class="btn btn--primary" href="#/library/watch-later">${icon('clock', 17)} Open Watch later</a>
      ${state.user ? '' : `<button class="btn btn--ghost" type="button" data-action="open-auth" data-mode="signin">${icon('user', 17)} Sign in</button>`}
      <button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Search the archive</button>`,
  })}</div>`;
}

function playlistViewHtml(playlist, videos, totalIds) {
  playlistFirstVideoId = videos[0]?.id || '';
  const head = playlistHeadHtml(playlist, videos.length);
  if (!videos.length) {
    const hadIds = totalIds > 0;
    return `<div class="page library-page playlist-page">
      ${head}
      ${statePanelHtml({
        iconName: hadIds ? 'hourglass' : 'list',
        eyebrow: hadIds ? 'NOT VERIFIABLE RIGHT NOW' : 'EMPTY PLAYLIST',
        title: hadIds
          ? 'Nothing in this playlist could be verified before the cutoff.'
          : 'This playlist is empty.',
        text: hadIds
          ? 'Its videos could not be verified as published before Nov 30, 2022, or could not be reached. Nothing newer is ever shown.'
          : 'Use Save on any watch page to add that video here. Thumbnail bookmarks add to Watch later. Only videos published before Nov 30, 2022 can be added.',
        actions: `<a class="btn btn--primary" href="#/">${icon('play', 17)} Explore the archive</a><button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Search for videos</button>`,
      })}
      ${libraryNoteHtml('watchLater')}
    </div>`;
  }
  const items = videos
    .map((v, index) => {
      return `
      <div class="playlist-item" data-playlist-video="${esc(v.id)}">
        ${videoCardHtml(v, { saved: isSaved(v.id), progress: progressFor(v.id) })}
        <div class="playlist-tools" role="group" aria-label="Reorder or remove ${esc(v.title)}">
          <span class="playlist-tools__pos" aria-hidden="true">${index + 1}</span>
          <button class="playlist-tool" type="button" data-action="playlist-move" data-dir="-1" data-id="${esc(v.id)}" aria-label="Move up" title="Move up" ${index === 0 ? 'disabled' : ''}>${icon('arrowUp', 15)}</button>
          <button class="playlist-tool" type="button" data-action="playlist-move" data-dir="1" data-id="${esc(v.id)}" aria-label="Move down" title="Move down" ${index === videos.length - 1 ? 'disabled' : ''}>${icon('arrowDown', 15)}</button>
          <button class="playlist-tool playlist-tool--danger" type="button" data-action="playlist-remove" data-id="${esc(v.id)}" aria-label="Remove from playlist" title="Remove from playlist">${icon('trash', 15)}</button>
        </div>
      </div>`;
    })
    .join('');
  return `<div class="page library-page playlist-page">
    ${head}
    <div class="video-grid playlist-grid">${items}</div>
    ${totalIds > videos.length ? `<p class="library-note">${icon('info', 15)} Showing the first ${videos.length} verified videos of ${totalIds} in this playlist.</p>` : ''}
    ${libraryNoteHtml('watchLater')}
  </div>`;
}

async function renderPlaylist(epoch, route) {
  const playlist = findPlaylist(route.id);
  if (!playlist) {
    playlistFirstVideoId = '';
    document.title = 'Playlist not found — BeforeTube';
    main.innerHTML = playlistMissingHtml();
    return;
  }
  document.title = `${playlist.name} — BeforeTube`;
  const requested = playlist.videoIds.slice(0, 100);
  if (!requested.length) {
    main.innerHTML = playlistViewHtml(playlist, [], 0);
    return;
  }
  main.innerHTML = `<div class="page library-page playlist-page">
    ${playlistHeadHtml(playlist, null)}
    <div class="video-grid">${gridSkeletonHtml(6)}</div>
  </div>`;
  const res = await fetchJson(`/api/videos?ids=${encodeURIComponent(requested.join(','))}`);
  if (epoch !== state.epoch) return;
  const latest = findPlaylist(route.id);
  if (!latest) {
    main.innerHTML = playlistMissingHtml();
    return;
  }
  if (!res.ok) {
    main.innerHTML = `<div class="page library-page playlist-page">
      ${playlistHeadHtml(latest, null)}
      ${statePanelHtml({
        iconName: 'alert',
        tone: 'danger',
        eyebrow: 'COULD NOT LOAD',
        title: 'This playlist could not be checked right now.',
        text: esc(errorMessageOf(res, 'The server did not respond. Please try again.')),
        actions: `<button class="btn btn--primary" type="button" data-action="retry-route">${icon('refresh', 17)} Try again</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Home</a>`,
      })}
    </div>`;
    return;
  }
  const videos = orderVideos(
    Array.isArray(res.data?.videos) ? res.data.videos : [],
    latest.videoIds.slice(0, 100),
  );
  main.innerHTML = playlistViewHtml(latest, videos, latest.videoIds.length);
  syncLibraryButtons();
}

async function movePlaylistItem(playlistId, videoId, dir) {
  const playlist = findPlaylist(playlistId);
  if (!playlist) return;
  const ids = playlist.videoIds.slice();
  const index = ids.indexOf(videoId);
  const target = index + dir;
  if (index < 0 || target < 0 || target >= ids.length) return;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  const res = await reorderPlaylist(playlistId, ids);
  if (!res.ok) {
    toast(res.error || 'Could not reorder the playlist.', 'alert');
    refreshLibraryChrome();
    return;
  }
  refreshLibraryChrome();
  await reloadPreservingScroll();
}

async function removePlaylistItem(playlistId, videoId) {
  const res = await removeFromPlaylist(playlistId, videoId);
  if (!res.ok) {
    toast(res.error || 'Could not remove that video from the playlist.', 'alert');
    return;
  }
  refreshLibraryChrome();
  toast('Removed from playlist', 'check');
  await reloadPreservingScroll();
}

// ---------------------------------------------------------------------------
// Watch page, channel page, and route rendering
// ---------------------------------------------------------------------------

const player = createPersistentPlayer({
  getRoute: () => state.route,
  navigateTo: (href) => navigateTo(href),
  getUpNext: () => watchPage?.getUpNext() ?? null,
  getResumePosition: (id) => getResumePosition(id),
  onProgress: (rec) => recordProgress(rec),
  autoplayEnabled: () => state.autoplay,
  setAutoplay: (value) => {
    state.autoplay = Boolean(value);
    try {
      localStorage.setItem(AUTOPLAY_KEY, state.autoplay ? '1' : '0');
    } catch {
      // Keep the in-memory preference.
    }
  },
  shortcutsBlocked: () => Boolean(state.modal),
});

const watchPage = createWatchPage({
  main,
  player,
  addToHistory: (id) => addToHistory(id),
  isSubscribed: (channelId) => isSubscribed(channelId),
  onWatchRendered: () => syncLibraryButtons(),
});

const channelPage = createChannelPage({
  main,
  isSubscribed: (channelId) => isSubscribed(channelId),
  isSaved: (id) => isSaved(id),
});

async function renderWatch(epoch, route) {
  document.title = 'Watch — BeforeTube';
  await watchPage.mount(epoch, route.id);
  if (epoch === state.epoch) syncLibraryButtons();
}

async function renderChannel(epoch, route) {
  document.title = 'Channel — BeforeTube';
  await channelPage.mount(epoch, route.id);
  if (epoch === state.epoch) syncLibraryButtons();
}

async function renderRoute({ scroll = true } = {}) {
  const epoch = ++state.epoch;
  searchSeq += 1;
  watchPage.cleanup();
  channelPage.cleanup();
  if (state.modal) {
    state.modal = null;
    renderModal();
  }
  state.route = parseRoute();
  const r = state.route;
  state.menuOpen = false;
  updateSidebar();
  updateAccountUi();
  syncSearchInput();
  if (document.body.classList.contains('nav-open')) setSidebarOpen(false);
  if (r.name !== 'watch' && player.isOpen()) player.enterMini();
  if (scroll) window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  document.title = 'BeforeTube — YouTube before Nov 30, 2022';
  playlistFirstVideoId = '';

  try {
    if (r.name === 'home') await renderHome(epoch, null);
    else if (r.name === 'browse') await renderHome(epoch, r.category);
    else if (r.name === 'results') await renderResults(epoch, r);
    else if (r.name === 'watch') await renderWatch(epoch, r);
    else if (r.name === 'channel') await renderChannel(epoch, r);
    else if (r.name === 'playlist') await renderPlaylist(epoch, r);
    else if (r.name === 'library') await renderLibrary(epoch, r);
    else if (r.name === 'about') {
      document.title = 'About the cutoff — BeforeTube';
      main.innerHTML = aboutHtml();
    } else {
      document.title = 'Page not found — BeforeTube';
      main.innerHTML = notFoundHtml();
    }
  } catch (err) {
    if (epoch !== state.epoch) return;
    console.error(err);
    main.innerHTML = `<div class="page">${statePanelHtml({
      iconName: 'alert',
      tone: 'danger',
      eyebrow: 'SOMETHING WENT WRONG',
      title: 'That page could not be rendered.',
      text: 'An unexpected error happened in the browser. Please try again.',
      actions: `<button class="btn btn--primary" type="button" data-action="retry-route">${icon('refresh', 17)} Try again</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Home</a>`,
    })}</div>`;
  }
}

// ---------------------------------------------------------------------------
// Modal form handlers
// ---------------------------------------------------------------------------

async function handleAuthSubmit(form) {
  const m = state.modal?.type === 'auth' ? state.modal : null;
  if (!m || m.busy) return;
  const data = new FormData(form);
  const username = normalizeText(data.get('username'));
  const password = String(data.get('password') || '');
  const displayName = normalizeText(data.get('displayName'));
  const isRegister = m.mode === 'register';
  m.username = username;
  const focusUser = () => {
    renderModal({ focus: '#auth-username' });
    const input = document.getElementById('auth-username');
    if (input) input.value = username;
  };
  if (!username) {
    m.error = 'Enter a username.';
    focusUser();
    return;
  }
  if (username.length < 3) {
    m.error = 'Usernames need at least 3 characters.';
    focusUser();
    return;
  }
  if (!password) {
    m.error = 'Enter your password.';
    renderModal();
    return;
  }
  if (isRegister && password.length < 8) {
    m.error = 'Passwords need at least 8 characters.';
    renderModal();
    return;
  }

  m.error = '';
  m.busy = true;
  renderModal();
  const guestSnapshot = exportGuestLibrary();
  const pendingGuest = guestHasData(guestSnapshot);
  const body = isRegister
    ? { username, password, ...(displayName ? { displayName } : {}) }
    : { username, password };
  const res = await fetchJson(isRegister ? '/api/auth/register' : '/api/auth/login', {
    method: 'POST',
    body,
    timeout: 30000,
  });

  if (!res.ok || !res.data?.user || !res.data?.library) {
    const still = state.modal?.type === 'auth' ? state.modal : null;
    if (still) {
      still.busy = false;
      still.error = errorMessageOf(
        res,
        isRegister ? 'Could not create that account.' : 'Could not sign in.',
      );
      renderModal({ focus: '#auth-username' });
      const input = document.getElementById('auth-username');
      if (input) input.value = username;
    }
    return;
  }

  state.user = res.data.user;
  applyServerLibrary(res.data.library);

  let imported = false;
  if (pendingGuest) {
    const imp = await fetchJson('/api/library/import', {
      method: 'POST',
      body: guestSnapshot,
      timeout: 30000,
    });
    if (imp.ok && imp.data?.library) {
      applyServerLibrary(imp.data.library);
      imported = true;
    }
  }
  if (!pendingGuest || imported) clearGuestStorage();

  if (state.modal?.type === 'auth') {
    state.modal = null;
    renderModal();
  }
  refreshLibraryChrome();
  if (imported) toast('Signed in — guest saves merged into your account', 'check');
  else if (pendingGuest) {
    toast('Signed in, but guest saves could not be merged yet — they will retry on the next load.', 'alert');
  } else {
    toast(
      isRegister
        ? 'Local account created — your library is ready'
        : `Welcome back, ${state.user.displayName || state.user.username}`,
      isRegister ? 'userPlus' : 'check',
    );
  }
  afterLibraryMutation();
}

function restoreModalInput(id, value) {
  const input = document.getElementById(id);
  if (input) input.value = value;
}

async function handleSavePlaylistToggle(checkbox) {
  const m = state.modal;
  if (!m || m.type !== 'save' || m.busy) return;
  const pid = checkbox.dataset.savePlaylist || '';
  const adding = checkbox.checked;
  const selector = `[data-save-playlist="${pid}"]`;
  m.error = '';
  m.newNameError = '';
  m.busy = true;
  renderModal({ focus: selector });

  const res = adding ? await addToPlaylist(pid, m.videoId) : await removeFromPlaylist(pid, m.videoId);
  if (state.modal !== m) return;
  m.busy = false;
  if (!res.ok) m.error = res.error || 'Could not update that playlist.';
  renderModal({ focus: selector });
  refreshLibraryChrome();
  afterLibraryMutation();
  if (res.ok) {
    const pl = findPlaylist(pid);
    toast(
      adding ? `Added to ${pl?.name || 'playlist'}` : `Removed from ${pl?.name || 'playlist'}`,
      adding ? 'bookmark' : 'check',
    );
  }
}

async function handleSaveNewPlaylist(form) {
  const m = state.modal;
  if (!m || m.type !== 'save' || m.busy) return;
  const input = form.querySelector('#save-new-name');
  const name = input ? input.value : '';
  const cleaned = cleanPlaylistName(name);
  m.error = '';
  m.newNameError = '';
  if (cleaned.error) {
    m.newNameError = cleaned.error;
    renderModal({ focus: '#save-new-name' });
    restoreModalInput('save-new-name', name);
    return;
  }
  if (state.lib.playlists.some((p) => p.name.toLowerCase() === cleaned.name.toLowerCase())) {
    m.newNameError = 'You already have a playlist with that name.';
    renderModal({ focus: '#save-new-name' });
    restoreModalInput('save-new-name', name);
    return;
  }

  m.busy = true;
  renderModal({ focus: '#save-new-name' });
  restoreModalInput('save-new-name', name);
  const created = await createPlaylist(cleaned.name);
  if (state.modal !== m) return;
  if (!created.ok) {
    m.busy = false;
    m.newNameError = created.error || 'Could not create the playlist.';
    renderModal({ focus: '#save-new-name' });
    restoreModalInput('save-new-name', name);
    return;
  }
  let targetId = created.playlistId || '';
  if (!targetId) {
    const match = state.lib.playlists.find(
      (p) => !p.isDefault && p.name.toLowerCase() === cleaned.name.toLowerCase(),
    );
    targetId = match?.id || '';
  }
  let addError = '';
  if (targetId) {
    const added = await addToPlaylist(targetId, m.videoId);
    if (!added.ok) addError = added.error || 'Playlist created, but the video could not be added.';
  } else {
    addError = 'Playlist created, but it could not be found to add the video.';
  }
  if (state.modal !== m) return;
  m.busy = false;
  if (addError) m.error = addError;
  renderModal({ focus: targetId ? `[data-save-playlist="${targetId}"]` : '#save-new-name' });
  refreshLibraryChrome();
  afterLibraryMutation();
  toast(
    addError ? 'Playlist created, but adding the video failed' : `Created “${cleaned.name}” and added the video`,
    addError ? 'alert' : 'check',
  );
}

async function handlePlaylistFormSubmit(form) {
  const m = state.modal;
  if (!m || m.type !== 'playlist-form' || m.busy) return;
  const input = form.querySelector('#playlist-name');
  const name = input ? input.value : '';
  m.name = name;
  const renaming = m.mode === 'rename';
  const cleaned = cleanPlaylistName(name);
  m.error = '';
  if (cleaned.error) {
    m.error = cleaned.error;
    renderModal();
    restoreModalInput('playlist-name', name);
    return;
  }
  const dup = state.lib.playlists.some(
    (p) => (!renaming || p.id !== m.playlistId) && p.name.toLowerCase() === cleaned.name.toLowerCase(),
  );
  if (dup) {
    m.error = 'You already have a playlist with that name.';
    renderModal();
    restoreModalInput('playlist-name', name);
    return;
  }

  m.busy = true;
  renderModal();
  restoreModalInput('playlist-name', name);
  const res = renaming
    ? await renamePlaylist(m.playlistId, cleaned.name)
    : await createPlaylist(cleaned.name);
  if (state.modal !== m) return;
  m.busy = false;
  if (!res.ok) {
    m.error = res.error || (renaming ? 'Could not rename the playlist.' : 'Could not create the playlist.');
    renderModal();
    restoreModalInput('playlist-name', name);
    return;
  }
  state.modal = null;
  renderModal();
  refreshLibraryChrome();
  if (renaming) {
    toast('Playlist renamed', 'edit');
    afterLibraryMutation();
  } else {
    toast(`Playlist “${cleaned.name}” created`, 'list');
    if (res.playlistId) navigateTo(playlistHref(res.playlistId));
    else afterLibraryMutation();
  }
}

async function handleDeletePlaylist() {
  const m = state.modal;
  if (!m || m.type !== 'delete-playlist' || m.busy) return;
  m.busy = true;
  m.error = '';
  renderModal();
  const res = await deletePlaylist(m.playlistId);
  if (state.modal !== m) return;
  m.busy = false;
  if (!res.ok) {
    m.error = res.error || 'Could not delete the playlist.';
    renderModal();
    return;
  }
  state.modal = null;
  renderModal();
  refreshLibraryChrome();
  toast(`Deleted “${m.name}”`, 'trash');
  navigateTo('#/library/watch-later');
}

async function logout() {
  state.menuOpen = false;
  const res = await fetchJson('/api/auth/logout', { method: 'POST', timeout: 15000 });
  updateAccountUi();
  if (!res.ok) {
    toast(errorMessageOf(res, 'Could not sign out. Please try again.'), 'alert');
    return;
  }
  state.user = null;
  loadGuestLibrary();
  refreshLibraryChrome();
  toast('Signed out — saving to this browser as a guest again', 'logOut');
  afterLibraryMutation();
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function handleAction(action, el) {
  switch (action) {
    case 'focus-search':
      searchInput.focus();
      searchInput.select();
      return true;
    case 'retry-route':
    case 'restart-search':
      void renderRoute({ scroll: false });
      return true;
    case 'retry-home':
      state.home = null;
      void reloadPreservingScroll();
      return true;
    case 'load-more-home':
      loadMoreHome();
      return true;
    case 'load-more-search':
      void loadMoreSearch();
      return true;
    case 'load-more-channel':
      void channelPage.loadMore();
      return true;
    case 'retry-related':
      watchPage.retryRelated();
      return true;
    case 'toggle-desc':
      watchPage.toggleDescription(el);
      return true;
    case 'reopen-player':
      watchPage.reopen();
      return true;
    case 'expand-player':
      player.expand();
      return true;
    case 'toggle-save':
      void toggleWatchLater(el.dataset.id);
      return true;
    case 'open-save':
      openSaveModal(el.dataset.id);
      return true;
    case 'toggle-like':
      void toggleLike(el.dataset.id);
      return true;
    case 'toggle-subscribe':
      if (el.dataset.busy === '1') return true;
      el.dataset.busy = '1';
      void toggleSubscribe(el).finally(() => {
        delete el.dataset.busy;
      });
      return true;
    case 'share':
      void shareVideo(el.dataset.id);
      return true;
    case 'surprise':
      void surpriseMe(el);
      return true;
    case 'clear-history':
      void clearHistory();
      return true;
    case 'open-auth':
      openAuthModal(el.dataset.mode === 'register' ? 'register' : 'signin');
      return true;
    case 'auth-mode':
      if (state.modal?.type === 'auth' && !state.modal.busy) {
        const input = document.getElementById('auth-username');
        if (input) state.modal.username = input.value;
        state.modal.mode = el.dataset.mode === 'register' ? 'register' : 'signin';
        state.modal.error = '';
        renderModal({ focus: '#auth-username' });
      }
      return true;
    case 'close-modal':
      closeModal();
      return true;
    case 'toggle-account-menu':
      state.menuOpen = !state.menuOpen;
      updateAccountUi();
      return true;
    case 'logout':
      void logout();
      return true;
    case 'new-playlist':
      openPlaylistFormModal({ mode: 'create' });
      return true;
    case 'rename-playlist': {
      const playlist = findPlaylist(el.dataset.id);
      if (playlist && !playlist.isDefault) {
        openPlaylistFormModal({ mode: 'rename', playlistId: playlist.id, name: playlist.name });
      }
      return true;
    }
    case 'delete-playlist':
      openDeletePlaylistModal(el.dataset.id);
      return true;
    case 'confirm-delete-playlist':
      void handleDeletePlaylist();
      return true;
    case 'playlist-move':
      if (state.route.name === 'playlist') {
        void movePlaylistItem(state.route.id, el.dataset.id, Number(el.dataset.dir) || 0);
      }
      return true;
    case 'playlist-remove':
      if (state.route.name === 'playlist') {
        void removePlaylistItem(state.route.id, el.dataset.id);
      }
      return true;
    case 'playlist-play':
      if (playlistFirstVideoId) navigateTo(watchHref(playlistFirstVideoId));
      else toast('No playable videos in this playlist yet.', 'alert');
      return true;
    case 'open-help':
      openHelpModal();
      return true;
    case 'open-app-update':
      openAppUpdateModal();
      return true;
    case 'install-app':
      void promptInstall();
      return true;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Events & boot
// ---------------------------------------------------------------------------

function readAutoplayPreference() {
  try {
    state.autoplay = localStorage.getItem(AUTOPLAY_KEY) !== '0';
  } catch {
    state.autoplay = true;
  }
}

function bindEvents() {
  window.addEventListener('hashchange', () => {
    void renderRoute({ scroll: true });
  });

  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const q = normalizeText(searchInput.value);
    if (!q) {
      searchInput.focus();
      return;
    }
    searchInput.value = q;
    updateSearchClear();
    closeSidebar();
    navigateTo(resultsHref(q, 'relevance'));
  });

  searchInput.addEventListener('input', updateSearchClear);
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchInput.value) {
      event.preventDefault();
      searchInput.value = '';
      updateSearchClear();
    }
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    updateSearchClear();
    searchInput.focus();
  });

  menuBtn.addEventListener('click', () => {
    setSidebarOpen(!document.body.classList.contains('nav-open'));
  });
  scrim.addEventListener('click', () => setSidebarOpen(false));

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (state.menuOpen && !(target && target.closest('.account'))) {
      closeAccountMenu();
    }
    const updateActionEl = target?.closest('[data-update-action]');
    if (
      updateActionEl &&
      runUpdateAction(appUpdater, updateActionEl.dataset.updateAction)
    ) {
      event.preventDefault();
      return;
    }
    const actionEl = target?.closest('[data-action]');
    if (actionEl && handleAction(actionEl.dataset.action, actionEl)) return;

    const card = target?.closest('[data-card-link]');
    if (
      card &&
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      !target.closest('a, button, input, label, select, textarea')
    ) {
      const selection = window.getSelection ? String(window.getSelection()) : '';
      if (selection) return;
      const link = card.querySelector('a[href^="#/watch"]');
      if (link) navigateTo(link.getAttribute('href'));
    }
  });

  document.addEventListener('change', (event) => {
    const el = event.target;
    if (
      el instanceof HTMLInputElement &&
      el.matches('[data-save-playlist]') &&
      state.modal?.type === 'save'
    ) {
      void handleSavePlaylistToggle(el);
    }
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'auth-form') {
      event.preventDefault();
      void handleAuthSubmit(form);
    } else if (form.id === 'save-new-playlist-form') {
      event.preventDefault();
      void handleSaveNewPlaylist(form);
    } else if (form.id === 'playlist-form') {
      event.preventDefault();
      void handlePlaylistFormSubmit(form);
    }
  });

  // Capture phase so Escape closes modals/menus before the player sees it.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        if (state.modal) {
          event.preventDefault();
          event.stopPropagation();
          closeModal();
          return;
        }
        if (state.menuOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeAccountMenu();
          return;
        }
        if (document.body.classList.contains('nav-open')) {
          event.preventDefault();
          event.stopPropagation();
          setSidebarOpen(false);
          menuBtn.focus({ preventScroll: true });
        }
        return;
      }
      const target = event.target;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (state.modal) return;
      if (event.key === '/') {
        event.preventDefault();
        searchInput.focus();
        searchInput.select();
      } else if (event.key === '?') {
        event.preventDefault();
        openHelpModal();
      }
    },
    true,
  );

  window.addEventListener('resize', () => {
    if (window.innerWidth >= 1024 && document.body.classList.contains('nav-open')) {
      document.body.classList.remove('nav-open');
      menuBtn.setAttribute('aria-expanded', 'false');
      scrim.hidden = true;
    }
  });
}

async function loadConfig() {
  const res = await fetchJson('/api/config', { timeout: 8000 });
  if (
    res.ok &&
    res.data &&
    Array.isArray(res.data.categories) &&
    res.data.categories.length &&
    res.data.categories.every((c) => c && c.id && c.name && c.icon)
  ) {
    state.config = {
      cutoffDate: res.data.cutoffDate || state.config.cutoffDate,
      cutoffLabel: res.data.cutoffLabel || state.config.cutoffLabel,
      categories: res.data.categories,
    };
  }
}

async function syncAuthOnBoot() {
  const res = await fetchJson('/api/auth/me', { timeout: 8000 });
  if (!res.ok) return;
  const user = res.data?.user;
  if (!user) return;
  state.user = user;

  // Merge anything saved as a guest in this browser before this load, then
  // pull the account's canonical library from the server.
  const guestSnapshot = exportGuestLibrary();
  const pendingGuest = guestHasData(guestSnapshot);
  let imported = false;
  if (pendingGuest) {
    const imp = await fetchJson('/api/library/import', {
      method: 'POST',
      body: guestSnapshot,
      timeout: 30000,
    });
    if (imp.ok && imp.data?.library) {
      applyServerLibrary(imp.data.library);
      imported = true;
    }
  }
  if (!imported) {
    const libRes = await fetchJson('/api/library', { timeout: 15000 });
    if (libRes.ok && libRes.data?.library) applyServerLibrary(libRes.data.library);
  }
  if (!pendingGuest || imported) clearGuestStorage();
  refreshLibraryChrome();
  if (imported) toast('Guest saves merged into your account', 'check');
  else if (pendingGuest) {
    toast('Guest saves could not be merged yet — they’ll retry on the next load.', 'alert');
  }
}

async function init() {
  installThumbFallback();
  installAvatarFallback();
  loadGuestLibrary();
  readAutoplayPreference();
  setupPwa();
  state.route = parseRoute();
  updateSidebar();
  updateAccountUi();
  syncSearchInput();
  bindEvents();
  setupAndroidUpdater();
  if (!location.hash) {
    history.replaceState(null, '', '#/');
  }
  await Promise.all([loadConfig(), syncAuthOnBoot()]);
  updateSidebar();
  updateAccountUi();
  await renderRoute({ scroll: false });
}

void init();
