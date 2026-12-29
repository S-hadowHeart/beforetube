// Persistent YouTube player: official IFrame embed, custom controls, keyboard
// shortcuts, theater/fullscreen/captions/speed, end-screen countdown, and a
// corner mini-player that survives route changes.

import { icon } from './icons.js';
import {
  esc,
  fmtClock,
  fmtDate,
  fmtViews,
  thumbUrl,
  watchHref,
} from './utils.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const VOL_KEY = 'beforetube.v2.volume';
const MUTED_KEY = 'beforetube.v2.muted';
const RATE_KEY = 'beforetube.v2.rate';
const CAPTION_PROBE_MS = 900;
const PROGRESS_REPORT_MS = 5000;
const MEDIA_REPORT_MS = 5000;
const IDLE_MS = 2800;

let ytApiPromise = null;

export function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(arg);
    };
    timer = setTimeout(() => {
      ytApiPromise = null;
      finish(reject, new Error('The YouTube player took too long to load.'));
    }, 14000);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        if (typeof previous === 'function') previous();
      } catch {
        // Ignore third-party callback errors.
      }
      if (window.YT?.Player) finish(resolve, window.YT);
      else {
        ytApiPromise = null;
        finish(reject, new Error('The YouTube player is unavailable right now.'));
      }
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      ytApiPromise = null;
      finish(reject, new Error('The YouTube player could not be loaded.'));
    };
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

function readNumber(key, fallback, min, max) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  } catch {
    return fallback;
  }
}

function readBool(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === '1';
  } catch {
    return fallback;
  }
}

function writeSetting(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Storage may be unavailable in private modes.
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// YouTube IFrame API error codes:
// https://developers.google.com/youtube/iframe_api_reference#onError
export function playbackErrorMessage(code) {
  const known = Number.isFinite(code) && code > 0 ? code : null;
  const label = known ? ` (YouTube error ${known})` : '';
  if (known === 101 || known === 150) {
    return `The video owner has disabled playback on other websites. Open it on YouTube instead${label}.`;
  }
  if (known === 100) {
    return `This video is private, removed, or otherwise unavailable on YouTube${label}.`;
  }
  if (known === 153) {
    let hint = '';
    try {
      const host = window.location.hostname;
      if (host === '127.0.0.1' || host === '::1' || host === '[::1]') {
        const port = window.location.port ? `:${window.location.port}` : '';
        hint = ` Open BeforeTube at http://localhost${port} instead of ${host}.`;
      }
    } catch {
      // Ignore an unreadable location.
    }
    return `YouTube blocked this embed because the page did not send a valid Referer${label}.${hint}`;
  }
  if (known === 2) return `YouTube rejected the player request${label}.`;
  if (known === 5) return `The YouTube player could not play this video in HTML5${label}.`;
  if (known) {
    return `YouTube could not play this video in an embed${label}. It may have embedding disabled or be unavailable.`;
  }
  return 'This video can’t be played in an embed. It may have embedding disabled or be unavailable.';
}

// Builds the JSON payload sent to the Android bridge and browser MediaSession.
// Kept pure so the cutoff-safe state mapping can be unit-tested without a DOM.
export function mediaControlPayload({
  video,
  hasNext = false,
  ended = false,
  playing = false,
  buffering = false,
  durationSeconds = 0,
  positionSeconds = 0,
  rate = 1,
} = {}) {
  if (!video || typeof video.id !== 'string' || !video.id) return null;
  const title =
    typeof video.title === 'string' && video.title.trim() ? video.title : 'Untitled video';
  const author =
    typeof video.author === 'string' && video.author.trim() ? video.author : 'Unknown channel';
  const rawDuration = Number(durationSeconds);
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
  const rawPosition = Number(positionSeconds);
  const safePosition = Number.isFinite(rawPosition) && rawPosition > 0 ? rawPosition : 0;
  const position =
    ended && duration > 0
      ? duration
      : clamp(safePosition, 0, duration > 0 ? duration : safePosition);
  const playbackState = ended
    ? 'ended'
    : playing
      ? 'playing'
      : buffering
        ? 'buffering'
        : 'paused';
  const rawRate = Number(rate);
  const safeRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1;
  return {
    videoId: video.id,
    title,
    author,
    state: playbackState,
    positionMs: Math.round(position * 1000),
    durationMs: Math.round(duration * 1000),
    rate: safeRate,
    hasNext: Boolean(hasNext),
  };
}

export function createPersistentPlayer(ctx) {
  const root = document.createElement('div');
  root.id = 'persistent-player';
  root.className = 'pp';
  root.hidden = true;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Video player');
  root.innerHTML = `
    <div class="pp__stage" id="pp-stage">
      <div id="pp-player-host" class="pp__host"></div>
      <div class="pp__loading" id="pp-loading">
        <span class="spinner" aria-hidden="true"></span>
        <span>Loading the YouTube player…</span>
      </div>
      <div class="pp__buffer" id="pp-buffer" hidden><span class="spinner" aria-hidden="true"></span></div>
      <div class="pp__error" id="pp-error" hidden></div>
      <div class="pp__bigplay" id="pp-bigplay" hidden>
        <button type="button" data-pp="toggle" aria-label="Play video">${icon('play', 30)}</button>
      </div>
      <div class="end-overlay pp__end" id="pp-end" hidden></div>
      <div class="pp__toast" id="pp-toast" role="status" hidden></div>
    </div>
    <div class="pp__controls" id="pp-controls">
      <div class="pp__progress-row">
        <span class="pp__time" id="pp-current">0:00</span>
        <div class="pp__progress">
          <div class="pp__buffer-bar" id="pp-buffer-bar"></div>
          <div class="pp__played-bar" id="pp-played-bar"></div>
          <input id="pp-seek" class="pp__seek" type="range" min="0" max="1000" step="1" value="0" aria-label="Seek" />
        </div>
        <span class="pp__time" id="pp-duration">0:00</span>
      </div>
      <div class="pp__buttons">
        <div class="pp__left">
          <button class="pp-btn pp-btn--play" type="button" data-pp="play" id="pp-play" aria-label="Play (k)" title="Play (k)">${icon('play', 21)}</button>
          <button class="pp-btn pp-btn--next" type="button" data-pp="next" id="pp-next" aria-label="Next video" title="Next video">${icon('next', 20)}</button>
          <button class="pp-btn" type="button" data-pp="mute" id="pp-mute" aria-label="Mute (m)" title="Mute (m)">${icon('volumeHigh', 20)}</button>
          <input id="pp-volume" class="pp__volume" type="range" min="0" max="100" step="1" value="100" aria-label="Volume" />
        </div>
        <div class="pp__right">
          <span class="pp__title" id="pp-title"></span>
          <button class="pp-btn pp-btn--text" type="button" data-pp="captions" id="pp-captions" aria-label="Captions (c)" title="Captions (c)" hidden>CC</button>
          <div class="pp-menu-wrap">
            <button class="pp-btn pp-btn--text" type="button" data-pp="speed" id="pp-speed" aria-label="Playback speed" title="Playback speed">1×</button>
            <div class="pp-menu" id="pp-speed-menu" hidden>
              ${SPEEDS.map(
                (rate) =>
                  `<button type="button" data-pp="speed-set" data-rate="${rate}" role="menuitemradio" aria-checked="${rate === 1}">${rate}×${rate === 1 ? ' <span>Normal</span>' : ''}</button>`,
              ).join('')}
            </div>
          </div>
          <button class="pp-btn" type="button" data-pp="mini" id="pp-mini" aria-label="Miniplayer (i)" title="Miniplayer (i)">${icon('miniplayer', 20)}</button>
          <button class="pp-btn" type="button" data-pp="theater" id="pp-theater" aria-label="Theater mode (t)" title="Theater mode (t)">${icon('theater', 20)}</button>
          <button class="pp-btn" type="button" data-pp="fullscreen" id="pp-fullscreen" aria-label="Fullscreen (f)" title="Fullscreen (f)">${icon('fullscreen', 20)}</button>
        </div>
      </div>
    </div>
    <div class="pp__mini-chrome" id="pp-mini-chrome">
      <div class="pp__mini-top">
        <span class="pp__mini-label">${icon('miniplayer', 13)} Miniplayer</span>
        <div class="pp__mini-actions">
          <button type="button" data-pp="expand" aria-label="Expand player (i)" title="Expand (i)">${icon('theater', 16)}</button>
          <button type="button" data-pp="close" aria-label="Close miniplayer" title="Close miniplayer">${icon('close', 16)}</button>
        </div>
      </div>
      <div class="pp__mini-title" id="pp-mini-title"></div>
    </div>`;

  document.body.appendChild(root);

  const stage = root.querySelector('#pp-stage');
  const loadingEl = root.querySelector('#pp-loading');
  const bufferEl = root.querySelector('#pp-buffer');
  const errorEl = root.querySelector('#pp-error');
  const bigPlayEl = root.querySelector('#pp-bigplay');
  const toastEl = root.querySelector('#pp-toast');
  const endEl = root.querySelector('#pp-end');
  const seekEl = root.querySelector('#pp-seek');
  const currentEl = root.querySelector('#pp-current');
  const durationEl = root.querySelector('#pp-duration');
  const playedBar = root.querySelector('#pp-played-bar');
  const bufferBar = root.querySelector('#pp-buffer-bar');
  const playBtn = root.querySelector('#pp-play');
  const nextBtn = root.querySelector('#pp-next');
  const muteBtn = root.querySelector('#pp-mute');
  const volumeEl = root.querySelector('#pp-volume');
  const titleEl = root.querySelector('#pp-title');
  const captionsBtn = root.querySelector('#pp-captions');
  const speedBtn = root.querySelector('#pp-speed');
  const speedMenu = root.querySelector('#pp-speed-menu');
  const miniBtn = root.querySelector('#pp-mini');
  const theaterBtn = root.querySelector('#pp-theater');
  const fullscreenBtn = root.querySelector('#pp-fullscreen');
  const miniTitleEl = root.querySelector('#pp-mini-title');

  // In the Android app, MainActivity injects BeforeTubeAndroid; it publishes a
  // native MediaSession + MediaStyle notification. Elsewhere we fall back to
  // the browser Media Session API so headphones and lock screens still work.
  const nativeMedia =
    typeof window !== 'undefined' &&
    window.BeforeTubeAndroid &&
    typeof window.BeforeTubeAndroid.updateMediaState === 'function'
      ? window.BeforeTubeAndroid
      : null;
  const webMediaSession =
    !nativeMedia && typeof navigator !== 'undefined' && 'mediaSession' in navigator
      ? navigator.mediaSession
      : null;

  const state = {
    current: null,
    mode: 'closed', // closed | docked | mini
    slot: null,
    theater: false,
    yt: null,
    ytReady: false,
    playerGen: 0,
    loadedVideoId: null,
    createdId: null,
    pendingStartAt: 0,
    playing: false,
    ended: false,
    buffering: false,
    error: null,
    duration: 0,
    currentTime: 0,
    buffered: 0,
    seeking: false,
    volume: readNumber(VOL_KEY, 100, 0, 100),
    muted: readBool(MUTED_KEY, false),
    rate: readNumber(RATE_KEY, 1, 0.25, 2),
    captionTracks: [],
    captionsAvailable: false,
    captionsOn: false,
    captionsProbedFor: null,
    menuOpen: false,
    endTimer: null,
    pollTimer: null,
    idleTimer: null,
    positionRaf: 0,
    toastTimer: null,
    captionTimer: null,
    lastReportAt: 0,
    lastReportTime: 0,
    lastMediaReportAt: 0,
    mediaWasActive: false,
    mediaKey: '',
    ro: null,
    creating: false,
  };
  document.body.classList.add('player-closed');

  // -------------------------------------------------------------------------
  // Positioning (docked over the watch-page slot, or fixed corner miniplayer)
  // -------------------------------------------------------------------------

  function updatePosition() {
    state.positionRaf = 0;
    if (state.mode === 'closed' || !state.current) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    if (state.mode === 'mini') {
      if (document.fullscreenElement !== root) {
        root.style.top = '';
        root.style.left = '';
        root.style.width = '';
        root.style.height = '';
        root.style.right = '';
        root.style.bottom = '';
      }
      return;
    }
    if (document.fullscreenElement === root) return;
    const slot = state.slot && state.slot.isConnected ? state.slot : document.getElementById('player-slot');
    if (!slot) {
      enterMini();
      return;
    }
    state.slot = slot;
    const rect = slot.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 24) {
      enterMini();
      return;
    }
    root.style.top = `${Math.round(rect.top)}px`;
    root.style.left = `${Math.round(rect.left)}px`;
    root.style.width = `${Math.round(rect.width)}px`;
    root.style.height = `${Math.round(rect.height)}px`;
    root.style.right = 'auto';
    root.style.bottom = 'auto';
  }

  function schedulePosition() {
    if (state.positionRaf) return;
    state.positionRaf = requestAnimationFrame(updatePosition);
  }

  function observeSlot(slot) {
    if (state.ro) {
      state.ro.disconnect();
      state.ro = null;
    }
    if (slot && typeof ResizeObserver === 'function') {
      state.ro = new ResizeObserver(schedulePosition);
      state.ro.observe(slot);
    }
  }

  // -------------------------------------------------------------------------
  // UI helpers
  // -------------------------------------------------------------------------

  function setMode(mode) {
    state.mode = mode;
    root.classList.toggle('pp--docked', mode === 'docked');
    root.classList.toggle('pp--mini', mode === 'mini');
    document.body.classList.toggle('player-is-mini', mode === 'mini');
    document.body.classList.toggle('player-closed', mode === 'closed');
    if (mode !== 'docked') {
      document.body.classList.remove('theater-mode');
      state.theater = false;
    }
    if (mode === 'docked' && !state.slot) {
      state.slot = document.getElementById('player-slot');
      if (state.slot) observeSlot(state.slot);
    }
    updatePosition();
    updateUi();
  }

  function hideEndOverlay() {
    if (state.endTimer) {
      clearInterval(state.endTimer);
      state.endTimer = null;
    }
    endEl.hidden = true;
    endEl.classList.remove('is-visible');
    endEl.innerHTML = '';
  }

  function showToast(message) {
    toastEl.innerHTML = `<span>${esc(message)}</span>`;
    toastEl.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastEl.innerHTML = '';
    }, 2200);
  }

  function updateNextButton() {
    const next = ctx.getUpNext?.() || null;
    const hasNext = Boolean(next && state.current && next.id !== state.current.id);
    nextBtn.disabled = !hasNext;
    nextBtn.title = hasNext ? `Next: ${next.title}` : 'No next video';
  }

  function updateCaptionButton() {
    captionsBtn.hidden = !state.captionsAvailable;
    captionsBtn.classList.toggle('is-on', state.captionsOn);
    captionsBtn.setAttribute('aria-pressed', String(state.captionsOn));
    captionsBtn.title = state.captionsOn ? 'Captions on (c)' : 'Captions off (c)';
  }

  // -------------------------------------------------------------------------
  // System media controls (Android notification/lock screen + browser MediaSession)
  // -------------------------------------------------------------------------

  function mediaPayload() {
    const c = state.current;
    if (!c || state.mode === 'closed' || state.error) return null;
    const next = ctx.getUpNext?.() || null;
    const hasNext = Boolean(next && next.id !== c.id);
    const durationSeconds = state.duration || Number(c.lengthSeconds) || 0;
    let positionSeconds = state.ended ? durationSeconds : state.currentTime || 0;
    if (!state.ended && state.yt && state.ytReady) {
      try {
        const live = Number(state.yt.getCurrentTime?.());
        if (Number.isFinite(live) && live >= 0) positionSeconds = live;
      } catch {
        // Keep the last polled position.
      }
    }
    return mediaControlPayload({
      video: c,
      hasNext,
      ended: state.ended,
      playing: state.playing,
      buffering: state.buffering,
      durationSeconds,
      positionSeconds,
      rate: state.rate,
    });
  }

  function publishMediaState({ force = false } = {}) {
    if (!nativeMedia && !webMediaSession) return;
    const now = Date.now();
    if (!force && now - state.lastMediaReportAt < MEDIA_REPORT_MS) return;
    const payload = mediaPayload();

    if (!payload) {
      if (!state.mediaWasActive) return;
      state.mediaWasActive = false;
      state.mediaKey = '';
      state.lastMediaReportAt = now;
      if (nativeMedia) {
        try {
          nativeMedia.updateMediaState(JSON.stringify({ state: 'closed' }));
        } catch {
          // Ignore a dead bridge during teardown.
        }
      }
      if (webMediaSession) {
        try {
          webMediaSession.metadata = null;
          webMediaSession.playbackState = 'none';
        } catch {
          // Ignore unsupported metadata.
        }
        try {
          webMediaSession.setPositionState();
        } catch {
          // Ignore unsupported position state.
        }
        try {
          webMediaSession.setActionHandler('nexttrack', null);
        } catch {
          // Ignore unsupported actions.
        }
      }
      return;
    }

    const first = !state.mediaWasActive;
    state.mediaWasActive = true;
    state.lastMediaReportAt = now;

    if (nativeMedia) {
      try {
        nativeMedia.updateMediaState(JSON.stringify(payload));
      } catch {
        // Ignore a dead bridge during teardown.
      }
    }

    if (!webMediaSession) return;
    const key = `${payload.videoId}|${payload.title}|${payload.author}`;
    if (first || state.mediaKey !== key) {
      state.mediaKey = key;
      try {
        if (typeof MediaMetadata === 'function') {
          webMediaSession.metadata = new MediaMetadata({
            title: payload.title,
            artist: payload.author,
            album: 'BeforeTube',
            artwork: [
              {
                src: `https://i.ytimg.com/vi/${encodeURIComponent(payload.videoId)}/hqdefault.jpg`,
                sizes: '480x360',
                type: 'image/jpeg',
              },
            ],
          });
        }
      } catch {
        // Ignore unsupported metadata.
      }
    }
    try {
      webMediaSession.playbackState =
        payload.state === 'playing' || payload.state === 'buffering' ? 'playing' : 'paused';
    } catch {
      // Ignore unsupported playback state.
    }
    try {
      if (payload.durationMs > 0) {
        const duration = payload.durationMs / 1000;
        const position = clamp(payload.positionMs / 1000, 0, duration);
        webMediaSession.setPositionState({
          duration,
          playbackRate: payload.rate > 0 ? payload.rate : 1,
          position,
        });
      } else {
        webMediaSession.setPositionState();
      }
    } catch {
      // Ignore unsupported position state.
    }
    try {
      webMediaSession.setActionHandler('nexttrack', payload.hasNext ? () => playNext() : null);
    } catch {
      // Ignore unsupported actions.
    }
  }

  function installWebMediaHandlers() {
    if (!webMediaSession) return;
    const set = (action, handler) => {
      try {
        webMediaSession.setActionHandler(action, handler);
      } catch {
        // Browsers support different subsets of actions.
      }
    };
    set('play', () => playMedia());
    set('pause', () => pauseMedia());
    set('seekto', (details) => {
      const seconds = Number(details?.seekTime);
      if (Number.isFinite(seconds)) seekTo(seconds);
    });
    set('seekbackward', (details) => {
      const offset = Number(details?.seekOffset);
      seekBy(-(Number.isFinite(offset) && offset > 0 ? offset : 10));
    });
    set('seekforward', (details) => {
      const offset = Number(details?.seekOffset);
      seekBy(Number.isFinite(offset) && offset > 0 ? offset : 10);
    });
    set('nexttrack', () => playNext());
  }

  function updateUi() {
    const c = state.current;
    root.classList.toggle('pp--playing', state.playing);
    root.classList.toggle('pp--paused', !state.playing);
    root.classList.toggle('pp--ended', state.ended);
    root.classList.toggle('pp--error', Boolean(state.error));
    root.classList.toggle('pp--loading', Boolean(c && state.mode !== 'closed' && !state.ytReady && !state.error));
    root.classList.toggle('pp--menu-open', state.menuOpen);

    playBtn.innerHTML = icon(state.playing ? 'pause' : 'play', 21);
    playBtn.setAttribute('aria-label', state.playing ? 'Pause (k)' : 'Play (k)');
    playBtn.title = state.playing ? 'Pause (k)' : 'Play (k)';
    bigPlayEl.hidden = !(state.ytReady && !state.playing && !state.ended && !state.error);

    muteBtn.innerHTML = icon(state.muted || state.volume === 0 ? 'volumeMute' : 'volumeHigh', 20);
    muteBtn.setAttribute(
      'aria-label',
      state.muted ? 'Unmute (m)' : 'Mute (m)',
    );
    muteBtn.title = state.muted ? 'Unmute (m)' : 'Mute (m)';
    if (document.activeElement !== volumeEl) volumeEl.value = String(Math.round(state.volume));
    const shownVolume = state.muted ? 0 : state.volume;
    volumeEl.style.setProperty('--vol', `${shownVolume}%`);

    speedBtn.textContent = `${state.rate}×`;
    speedMenu.hidden = !state.menuOpen;
    speedMenu.querySelectorAll('[data-pp="speed-set"]').forEach((btn) => {
      const active = Number(btn.dataset.rate) === state.rate;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    miniBtn.innerHTML = icon('miniplayer', 20);
    miniBtn.title = state.mode === 'mini' ? 'Expand player (i)' : 'Miniplayer (i)';
    miniBtn.setAttribute('aria-label', miniBtn.title);
    theaterBtn.classList.toggle('is-on', state.theater);
    theaterBtn.setAttribute('aria-pressed', String(state.theater));
    const fs = document.fullscreenElement === root;
    fullscreenBtn.innerHTML = icon(fs ? 'exitFullscreen' : 'fullscreen', 20);
    fullscreenBtn.title = fs ? 'Exit fullscreen (f)' : 'Fullscreen (f)';
    fullscreenBtn.setAttribute('aria-label', fullscreenBtn.title);

    if (c) {
      titleEl.textContent = c.title || '';
      miniTitleEl.textContent = c.title || '';
      loadingEl.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>Loading “${esc(c.title || 'video')}”…</span>`;
      root.setAttribute('aria-label', `Video player — ${c.title || ''}`);
    }
    updateNextButton();
    updateCaptionButton();
  }

  function updateProgressDom() {
    const duration = state.duration || 0;
    const t = clamp(state.currentTime || 0, 0, duration || state.currentTime || 0);
    currentEl.textContent = fmtClock(t);
    durationEl.textContent = fmtClock(duration);
    const pct = duration > 0 ? clamp((t / duration) * 100, 0, 100) : 0;
    const bufPct = clamp((state.buffered || 0) * 100, 0, 100);
    playedBar.style.width = `${pct}%`;
    bufferBar.style.width = `${Math.max(pct, bufPct)}%`;
    seekEl.style.setProperty('--seek', `${pct}%`);
    if (!state.seeking) seekEl.value = String(Math.round(pct * 10));
  }

  function showControls() {
    root.classList.remove('is-idle');
    if (state.idleTimer) clearTimeout(state.idleTimer);
    if (state.mode === 'docked' && state.playing && !state.menuOpen) {
      state.idleTimer = setTimeout(() => {
        if (state.playing && state.mode === 'docked' && !state.menuOpen) {
          root.classList.add('is-idle');
        }
      }, IDLE_MS);
    }
  }

  function showPlaybackError(message, video, code = null) {
    state.error = message || 'This video could not be played.';
    state.playing = false;
    state.buffering = false;
    hideEndOverlay();
    loadingEl.hidden = true;
    bufferEl.hidden = true;
    const id = video?.id || state.current?.id || '';
    errorEl.hidden = false;
    errorEl.dataset.code = Number.isFinite(code) && code > 0 ? String(code) : '';
    errorEl.innerHTML = `
      <div class="pp__error-box">
        ${icon('alert', 26)}
        <p>${esc(state.error)}</p>
        <a class="btn btn--small btn--light" href="https://www.youtube.com/watch?v=${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer">
          ${icon('external', 15)} Open on YouTube
        </a>
      </div>`;
    updateUi();
    publishMediaState({ force: true });
  }

  function clearError() {
    state.error = null;
    errorEl.hidden = true;
    errorEl.dataset.code = '';
    errorEl.innerHTML = '';
  }

  // -------------------------------------------------------------------------
  // YouTube player lifecycle
  // -------------------------------------------------------------------------

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function startPolling() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(syncTime, 250);
  }

  function destroyPlayer() {
    state.playerGen += 1;
    stopPolling();
    clearTimeout(state.captionTimer);
    if (state.ro) {
      state.ro.disconnect();
      state.ro = null;
    }
    if (state.yt) {
      const old = state.yt;
      state.yt = null;
      try {
        old.destroy();
      } catch {
        // Iframe may already be gone.
      }
    }
    state.ytReady = false;
    state.loadedVideoId = null;
    state.createdId = null;
    state.playing = false;
    state.buffering = false;
    state.ended = false;
    state.captionTracks = [];
    state.captionsAvailable = false;
    state.captionsOn = false;
    state.captionsProbedFor = null;
    const stale = document.getElementById('pp-player-host');
    if (stale) stale.remove();
  }

  function applyVolumeToPlayer() {
    if (!state.yt) return;
    try {
      state.yt.setVolume(Math.round(state.volume));
      if (state.muted) state.yt.mute();
      else state.yt.unMute();
    } catch {
      // Ignore API race conditions.
    }
  }

  function applyRateToPlayer() {
    if (!state.yt?.setPlaybackRate) return;
    try {
      state.yt.setPlaybackRate(state.rate);
    } catch {
      // Some embeds disallow a rate; the UI keeps the preference.
    }
  }

  function reportProgress(force = false) {
    const c = state.current;
    if (!c || !state.yt || !state.ytReady) return;
    const now = Date.now();
    const time = Number(state.yt.getCurrentTime?.() || state.currentTime || 0);
    if (!force && now - state.lastReportAt < PROGRESS_REPORT_MS) return;
    if (!force && Math.abs(time - state.lastReportTime) < 2) return;
    state.lastReportAt = now;
    state.lastReportTime = time;
    ctx.onProgress?.({
      id: c.id,
      position: state.ended ? state.duration || time : time,
      duration: state.duration || Number(c.lengthSeconds) || 0,
      ended: state.ended,
    });
  }

  function syncTime() {
    const yt = state.yt;
    if (!yt || !state.ytReady) return;
    try {
      const rawTime = Number(yt.getCurrentTime?.());
      const rawDuration = Number(yt.getDuration?.());
      if (Number.isFinite(rawDuration) && rawDuration > 0) state.duration = rawDuration;
      if (Number.isFinite(rawTime) && !state.ended && !state.seeking) {
        state.currentTime = rawTime;
      }
      const frac = Number(yt.getVideoLoadedFraction?.());
      if (Number.isFinite(frac)) state.buffered = clamp(frac, 0, 1);
      updateProgressDom();
      if (state.playing) {
        reportProgress(false);
        publishMediaState();
      }
    } catch {
      // Player may be mid-transition.
    }
  }

  function probeCaptions() {
    const c = state.current;
    if (!c || !state.yt || state.captionsProbedFor === c.id) return;
    state.captionsProbedFor = c.id;
    state.captionTracks = [];
    state.captionsAvailable = false;
    state.captionsOn = false;
    try {
      state.yt.loadModule?.('captions');
    } catch {
      // Module loading is best effort.
    }
    clearTimeout(state.captionTimer);
    state.captionTimer = setTimeout(() => {
      if (!state.yt || !state.current || state.current.id !== c.id) return;
      try {
        const list = state.yt.getOption?.('captions', 'tracklist') || [];
        state.captionTracks = Array.isArray(list) ? list.slice() : [];
        state.captionsAvailable = state.captionTracks.length > 0;
        const track = state.yt.getOption?.('captions', 'track');
        state.captionsOn = Boolean(
          track && typeof track === 'object' && track.languageCode && Object.keys(track).length,
        );
      } catch {
        state.captionsAvailable = false;
        state.captionsOn = false;
      }
      updateCaptionButton();
    }, CAPTION_PROBE_MS);
  }

  function handleStateChange(data) {
    const YT = window.YT;
    if (!YT || !state.current) return;
    switch (data) {
      case YT.PlayerState.PLAYING:
        state.playing = true;
        state.buffering = false;
        state.ended = false;
        state.error = null;
        loadingEl.hidden = true;
        bufferEl.hidden = true;
        hideEndOverlay();
        applyRateToPlayer();
        startPolling();
        probeCaptions();
        showControls();
        reportProgress(false);
        updateUi();
        publishMediaState({ force: true });
        break;
      case YT.PlayerState.PAUSED:
        state.playing = false;
        state.buffering = false;
        loadingEl.hidden = true;
        bufferEl.hidden = true;
        reportProgress(true);
        showControls();
        updateUi();
        publishMediaState({ force: true });
        break;
      case YT.PlayerState.BUFFERING:
        state.buffering = true;
        loadingEl.hidden = true;
        bufferEl.hidden = false;
        updateUi();
        publishMediaState({ force: true });
        break;
      case YT.PlayerState.ENDED:
        state.playing = false;
        state.buffering = false;
        state.ended = true;
        state.currentTime = state.duration || state.currentTime;
        state.buffered = 1;
        bufferEl.hidden = true;
        updateProgressDom();
        state.lastReportAt = 0;
        reportProgress(true);
        showControls();
        updateUi();
        renderEndOverlay();
        publishMediaState({ force: true });
        break;
      case YT.PlayerState.CUED:
        loadingEl.hidden = true;
        break;
      default:
        break;
    }
  }

  async function createPlayer() {
    let YT;
    try {
      YT = await loadYouTubeApi();
    } catch (err) {
      if (state.current && state.mode !== 'closed') {
        showPlaybackError(err.message || 'The YouTube player could not be loaded.', state.current);
      }
      return;
    }
    if (!state.current || state.mode === 'closed') return;
    const video = state.current;
    const startAt = state.pendingStartAt || 0;
    state.pendingStartAt = 0;
    state.createdId = video.id;
    state.loadedVideoId = video.id;
    const gen = ++state.playerGen;

    // Make sure the host is a fresh element (the previous one was replaced by
    // YouTube's iframe when the player was created).
    const stale = document.getElementById('pp-player-host');
    if (stale) stale.remove();
    const host = document.createElement('div');
    host.id = 'pp-player-host';
    host.className = 'pp__host';
    stage.insertBefore(host, stage.firstChild);

    loadingEl.hidden = false;
    bufferEl.hidden = true;
    hideEndOverlay();
    clearError();
    updateUi();

    try {
      const instance = new YT.Player('pp-player-host', {
        videoId: video.id,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          iv_load_policy: 3,
          playsinline: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (event) => {
            if (gen !== state.playerGen || !state.current || state.mode === 'closed') return;
            state.yt = event.target;
            state.ytReady = true;
            state.loading = false;
            applyVolumeToPlayer();
            applyRateToPlayer();
            state.duration = Number(event.target.getDuration?.()) || Number(state.current.lengthSeconds) || 0;
            startPolling();
            let shouldStart = state.pendingStartAt || 0;
            if (state.current.id !== state.createdId) {
              // Another valid watch page opened while the API was loading.
              state.createdId = state.current.id;
              state.loadedVideoId = state.current.id;
              shouldStart = state.pendingStartAt || 0;
              state.pendingStartAt = 0;
              try {
                state.yt.loadVideoById({
                  videoId: state.current.id,
                  ...(shouldStart > 0 ? { startSeconds: shouldStart } : {}),
                });
              } catch {
                // onError handles visible failures.
              }
            } else {
              if (startAt > 0) {
                try {
                  event.target.seekTo(startAt, true);
                } catch {
                  // Ignore seek race.
                }
              }
              try {
                event.target.playVideo();
              } catch {
                // If autoplay is blocked, the big play button remains available.
              }
            }
            updateUi();
          },
          onStateChange: (event) => {
            if (gen !== state.playerGen) return;
            if (!state.yt) state.yt = event.target;
            handleStateChange(event.data);
          },
          onError: (event) => {
            if (gen !== state.playerGen) return;
            const code = Number(event?.data);
            showPlaybackError(playbackErrorMessage(code), state.current, code);
          },
        },
      });
      if (gen !== state.playerGen) {
        try {
          instance.destroy();
        } catch {
          // Ignore.
        }
      }
    } catch {
      showPlaybackError('The YouTube player could not start.', state.current);
    }
  }

  function startLoadedVideo(video, startAt) {
    if (!state.yt) return;
    state.loadedVideoId = video.id;
    state.createdId = video.id;
    state.pendingStartAt = 0;
    state.duration = Number(video.lengthSeconds) || 0;
    state.currentTime = 0;
    state.buffered = 0;
    state.ended = false;
    state.seeking = false;
    state.lastReportAt = 0;
    state.lastReportTime = 0;
    state.captionsProbedFor = null;
    hideEndOverlay();
    clearError();
    hideEndOverlay();
    loadingEl.hidden = true;
    bufferEl.hidden = false;
    try {
      state.yt.loadVideoById({
        videoId: video.id,
        ...(startAt > 0 ? { startSeconds: startAt } : {}),
      });
      applyVolumeToPlayer();
      applyRateToPlayer();
      state.yt.playVideo();
    } catch {
      showPlaybackError('The YouTube player could not start.', video);
    }
    updateProgressDom();
    updateUi();
    publishMediaState({ force: true });
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  function ifReady(fn) {
    if (!state.yt || !state.ytReady || state.mode === 'closed' || state.error) return;
    try {
      fn(state.yt);
    } catch {
      // Ignore transient API errors.
    }
  }

  function playMedia() {
    if (!state.current || state.mode === 'closed' || state.error) return;
    if (!state.ytReady) {
      state.pendingPlay = true;
      return;
    }
    ifReady((yt) => {
      if (state.ended) {
        replay();
        return;
      }
      if (!state.playing) yt.playVideo();
    });
  }

  function pauseMedia() {
    if (!state.current || state.mode === 'closed' || state.error) return;
    ifReady((yt) => {
      yt.pauseVideo();
    });
  }

  function togglePlay() {
    if (!state.current) return;
    if (!state.ytReady) {
      state.pendingPlay = true;
      return;
    }
    ifReady((yt) => {
      if (state.ended) {
        replay();
        return;
      }
      const now = Number(yt.getCurrentTime?.() || state.currentTime);
      if (state.duration > 0 && now >= state.duration - 0.25) {
        state.ended = true;
        replay();
        return;
      }
      if (state.playing) yt.pauseVideo();
      else yt.playVideo();
    });
  }

  function seekTo(seconds) {
    if (!state.current) return;
    ifReady((yt) => {
      const dur = state.duration || Number(yt.getDuration?.()) || 0;
      const target = clamp(Number(seconds) || 0, 0, Math.max(0, dur - 0.05));
      const wasEnded = state.ended;
      state.currentTime = target;
      state.ended = false;
      hideEndOverlay();
      yt.seekTo(target, true);
      if (wasEnded) yt.playVideo();
      updateProgressDom();
      updateUi();
      showControls();
      publishMediaState({ force: true });
    });
  }

  function seekBy(delta) {
    if (!state.current) return;
    const base = Number(state.yt?.getCurrentTime?.() ?? state.currentTime) || 0;
    seekTo(base + delta);
  }

  function seekToRatio(ratio) {
    const dur = state.duration || Number(state.yt?.getDuration?.()) || 0;
    if (!dur) return;
    seekTo(clamp(ratio, 0, 1) * dur);
  }

  function setVolume(value, { mute = false } = {}) {
    state.volume = clamp(Math.round(Number(value) || 0), 0, 100);
    if (mute) state.muted = false;
    writeSetting(VOL_KEY, state.volume);
    if (mute) writeSetting(MUTED_KEY, '0');
    ifReady((yt) => {
      yt.setVolume(state.volume);
      if (state.muted) yt.mute();
      else yt.unMute();
    });
    updateUi();
  }

  function changeVolume(delta) {
    if (state.muted && delta > 0) state.muted = false;
    setVolume(clamp(state.volume + delta, 0, 100), { mute: true });
    showControls();
  }

  function toggleMute() {
    state.muted = !state.muted;
    writeSetting(MUTED_KEY, state.muted ? '1' : '0');
    ifReady((yt) => {
      if (state.muted) yt.mute();
      else {
        if (state.volume === 0) {
          state.volume = 40;
          writeSetting(VOL_KEY, 40);
        }
        yt.setVolume(state.volume);
        yt.unMute();
      }
    });
    updateUi();
    showToast(state.muted ? 'Muted' : 'Unmuted');
    showControls();
  }

  function applyRate(rate, { announce = true } = {}) {
    const next = clamp(Number(rate) || 1, 0.25, 2);
    state.rate = next;
    writeSetting(RATE_KEY, next);
    ifReady((yt) => yt.setPlaybackRate(next));
    state.menuOpen = false;
    updateUi();
    showControls();
    if (announce) showToast(`Playback speed ${next}×`);
    publishMediaState({ force: true });
  }

  function adjustSpeed(direction) {
    const index = RATES.findIndex((r) => r >= state.rate - 0.001);
    const current = index >= 0 ? index : RATES.indexOf(1);
    const nextIndex = clamp(current + direction, 0, RATES.length - 1);
    applyRate(RATES[nextIndex]);
  }

  async function toggleCaptions() {
    if (!state.current) return;
    if (!state.ytReady) return;
    if (!state.captionsAvailable) {
      probeCaptions();
      showToast('Checking for captions…');
      return;
    }
    try {
      if (state.captionsOn) {
        state.yt.setOption('captions', 'track', {});
        state.captionsOn = false;
        showToast('Captions off');
      } else {
        const track =
          state.captionTracks.find((t) => /^en/i.test(String(t.languageCode || ''))) ||
          state.captionTracks[0];
        if (!track) {
          showToast('No captions available for this video');
          return;
        }
        state.yt.setOption('captions', 'track', track);
        state.captionsOn = true;
        showToast('Captions on');
      }
    } catch {
      showToast('Captions are not available for this video');
    }
    updateCaptionButton();
    showControls();
  }

  function setTheater(on, { silent = false } = {}) {
    if (!state.current) return;
    if (state.mode === 'mini') {
      if (!on) return;
      expand();
    }
    state.theater = Boolean(on);
    document.body.classList.toggle('theater-mode', state.theater && state.mode === 'docked');
    ctx.onTheaterChange?.(state.theater);
    if (!silent) {
      showToast(state.theater ? 'Theater mode on' : 'Theater mode off');
      showControls();
    }
    updateUi();
    requestAnimationFrame(() => {
      schedulePosition();
      setTimeout(schedulePosition, 60);
    });
  }

  function toggleTheater() {
    if (state.mode === 'mini') {
      expand();
      setTimeout(() => setTheater(true), 80);
      return;
    }
    setTheater(!state.theater);
  }

  function toggleFullscreen() {
    if (!state.current) return;
    if (document.fullscreenElement === root) {
      document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (!root.requestFullscreen) {
      showToast('Fullscreen is not supported in this browser');
      return;
    }
    root.requestFullscreen().catch(() => {
      showToast('Could not enter fullscreen');
    });
  }

  function enterMini() {
    if (!state.current || state.mode === 'closed') return;
    if (state.mode === 'mini') return;
    setTheater(false, { silent: true });
    setMode('mini');
    showControls();
  }

  function closePlayer() {
    hideEndOverlay();
    if (state.mode !== 'closed') reportProgress(true);
    clearTimeout(state.toastTimer);
    clearTimeout(state.captionTimer);
    if (state.idleTimer) clearTimeout(state.idleTimer);
    state.idleTimer = null;
    destroyPlayer();
    state.current = null;
    state.mode = 'closed';
    state.error = null;
    state.duration = 0;
    state.currentTime = 0;
    state.buffered = 0;
    state.menuOpen = false;
    state.pendingStartAt = 0;
    state.lastReportAt = 0;
    state.lastReportTime = 0;
    root.hidden = true;
    root.classList.remove('pp--docked', 'pp--mini', 'pp--playing', 'is-idle', 'pp--menu-open');
    document.body.classList.remove('player-is-mini', 'theater-mode');
    document.body.classList.add('player-closed');
    ctx.onTheaterChange?.(false);
    ctx.onClosed?.();
    publishMediaState({ force: true });
  }

  function expand() {
    if (!state.current) return;
    const route = ctx.getRoute?.();
    if (route && route.name === 'watch' && route.id === state.current.id) {
      state.slot = document.getElementById('player-slot');
      if (state.slot) {
        observeSlot(state.slot);
        setMode('docked');
        return;
      }
    }
    ctx.navigateTo?.(watchHref(state.current.id));
  }

  function toggleMini() {
    if (!state.current) return;
    if (state.mode === 'mini') expand();
    else if (state.mode === 'docked') enterMini();
  }

  function replay() {
    if (!state.current) return;
    if (!state.ytReady) return;
    ifReady((yt) => {
      state.ended = false;
      state.playing = true;
      hideEndOverlay();
      clearError();
      yt.seekTo(0, true);
      yt.playVideo();
      updateUi();
      showControls();
      publishMediaState({ force: true });
    });
  }

  function playNext() {
    const next = ctx.getUpNext?.() || null;
    if (!next || !state.current || next.id === state.current.id) {
      showToast('No next video queued');
      return;
    }
    ctx.navigateTo?.(watchHref(next.id));
  }

  function renderEndOverlay() {
    if (state.endTimer) {
      clearInterval(state.endTimer);
      state.endTimer = null;
    }
    if (!state.current || !state.ended || state.mode === 'closed') {
      hideEndOverlay();
      return;
    }
    const next = ctx.getUpNext?.() || null;
    const usableNext = next && next.id !== state.current.id ? next : null;
    const autoplay = Boolean(ctx.autoplayEnabled?.());
    endEl.hidden = false;
    endEl.classList.add('is-visible');
    endEl.innerHTML = `
      <div class="end-overlay__inner">
        <div class="eyebrow">UP NEXT BEFORE THE CUTOFF</div>
        <div class="end-mini-label">${
          usableNext ? `Up next: ${esc(usableNext.title)}` : 'Video ended'
        }</div>
        ${
          usableNext
            ? `<a class="end-next" href="${watchHref(usableNext.id)}">
                 <span class="end-next__thumb thumb"><img src="${thumbUrl(usableNext.id, 'hq')}" alt=""></span>
                 <span class="end-next__text">
                   <strong>${esc(usableNext.title)}</strong>
                   <span>${esc(usableNext.author)} · ${fmtViews(usableNext.views)} · ${esc(fmtDate(usableNext.date))}</span>
                 </span>
               </a>`
            : `<p class="end-empty">That’s the end of this thread — no newer suggestions, by design.</p>`
        }
        <div class="end-actions">
          <button class="btn btn--light" type="button" data-pp="replay">${icon('refresh', 17)} Replay</button>
          ${
            usableNext
              ? `<a class="btn btn--primary" href="${watchHref(usableNext.id)}">${icon('play', 17)} Play now</a>`
              : `<a class="btn btn--primary" href="#/">Explore the archive</a>`
          }
        </div>
        <div class="end-autoplay">
          <label class="switch">
            <input type="checkbox" id="pp-autoplay-toggle" data-pp="autoplay" ${autoplay ? 'checked' : ''}>
            <span class="switch__track" aria-hidden="true"></span>
            <span>Autoplay next</span>
          </label>
          <span class="end-countdown" id="pp-end-countdown">${
            usableNext && autoplay ? 'Playing next in 5s' : autoplay ? '' : 'Autoplay is off'
          }</span>
        </div>
      </div>`;

    if (usableNext && autoplay) {
      let remaining = 5;
      state.endTimer = setInterval(() => {
        if (!state.ended || !state.current || state.mode === 'closed') {
          clearInterval(state.endTimer);
          state.endTimer = null;
          return;
        }
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(state.endTimer);
          state.endTimer = null;
          ctx.navigateTo?.(watchHref(usableNext.id));
          return;
        }
        const el = dashboardCountdown();
        if (el) el.textContent = `Playing next in ${remaining}s`;
      }, 1000);
    }
  }

  function dashboardCountdown() {
    return document.getElementById('pp-end-countdown');
  }

  // -------------------------------------------------------------------------
  // Opening videos
  // -------------------------------------------------------------------------

  function openVideo(video, { slot = null, startAt = null } = {}) {
    if (!video || !/^[A-Za-z0-9_-]{11}$/.test(video.id || '')) return;
    const sameVideo = state.current?.id === video.id;
    const prev = state.current;
    state.current = video;
    state.slot = slot || document.getElementById('player-slot');
    if (state.slot) observeSlot(state.slot);
    state.mode = 'docked';
    state.error = null;
    hideEndOverlay();
    clearError();
    if (!sameVideo) {
      state.duration = Number(video.lengthSeconds) || 0;
      state.currentTime = 0;
      state.buffered = 0;
      state.playing = false;
      state.ended = false;
      state.buffering = false;
      state.lastReportAt = 0;
      state.lastReportTime = 0;
      const resume =
        startAt === null || startAt === undefined
          ? Number(ctx.getResumePosition?.(video.id) || 0)
          : Number(startAt) || 0;
      const dur = Number(video.lengthSeconds) || 0;
      const useResume =
        Number.isFinite(resume) && resume > 10 && (!dur || resume < dur - 15) ? resume : 0;
      state.pendingStartAt = useResume;
      state.captionTracks = [];
      state.captionsAvailable = false;
      state.captionsOn = false;
      state.captionsProbedFor = null;
    } else if (!state.yt) {
      state.pendingStartAt = Number(startAt) || 0;
    }
    if (!sameVideo && prev && state.ytReady && state.yt) {
      // Reuse the same iframe for seamless navigation between videos.
      state.slot = slot || document.getElementById('player-slot');
      if (state.slot) observeSlot(state.slot);
      startLoadedVideo(video, state.pendingStartAt);
      setMode('docked');
      updateProgressDom();
      return;
    }
    setMode('docked');
    updateProgressDom();
    updateUi();
    if (!state.yt && !state.ytReady) {
      if (state.current) state.createdId = state.createdId || video.id;
      // If a previous creation is already in flight for this same video, let
      // its onReady handle the latest state. Otherwise create it now.
      if (!state.creating) {
        state.creating = true;
        void createPlayer().finally(() => {
          state.creating = false;
        });
      }
    } else if (state.yt && state.loadedVideoId !== video.id) {
      startLoadedVideo(video, state.pendingStartAt);
    } else if (state.yt && state.loadedVideoId === video.id) {
      setMode('docked');
    }
    updateUi();
    publishMediaState({ force: true });
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  root.addEventListener('click', (event) => {
    const target = event.target.closest('[data-pp]');
    if (!target || !root.contains(target)) return;
    const action = target.dataset.pp;
    if (action === 'toggle' || action === 'play') togglePlay();
    else if (action === 'next') playNext();
    else if (action === 'mute') toggleMute();
    else if (action === 'captions') void toggleCaptions();
    else if (action === 'speed') {
      state.menuOpen = !state.menuOpen;
      updateUi();
      showControls();
    } else if (action === 'speed-set') {
      applyRate(target.dataset.rate);
    } else if (action === 'mini') toggleMini();
    else if (action === 'theater') toggleTheater();
    else if (action === 'fullscreen') toggleFullscreen();
    else if (action === 'expand') expand();
    else if (action === 'close') closePlayer();
    else if (action === 'replay') replay();
  });

  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el === seekEl) {
      state.seeking = true;
      const dur = state.duration || 0;
      const preview = dur * (Number(el.value) / 1000);
      state.currentTime = preview;
      currentEl.textContent = fmtClock(preview);
      const pct = Number(el.value) / 10;
      playedBar.style.width = `${pct}%`;
      el.style.setProperty('--seek', `${pct}%`);
      showControls();
    } else if (el === volumeEl) {
      setVolume(Number(el.value), { mute: true });
      showControls();
    }
  });

  root.addEventListener('change', (event) => {
    const el = event.target;
    if (el === seekEl) {
      state.seeking = false;
      const dur = state.duration || Number(state.yt?.getDuration?.()) || 0;
      const targetTime = dur * (Number(el.value) / 1000);
      seekTo(targetTime);
      el.blur();
    } else if (el === volumeEl) {
      setVolume(Number(el.value), { mute: true });
      el.blur();
    } else if (el && el.id === 'pp-autoplay-toggle') {
      const on = Boolean(el.checked);
      ctx.setAutoplay?.(on);
      showToast(on ? 'Autoplay next is on' : 'Autoplay next is off');
      renderEndOverlay();
    }
  });

  root.addEventListener('mousemove', showControls);
  root.addEventListener('pointerdown', showControls);
  root.addEventListener('mouseenter', showControls);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.menuOpen) {
      state.menuOpen = false;
      updateUi();
    }
  });

  // Close the speed menu when clicking outside it.
  document.addEventListener('click', (event) => {
    if (!state.menuOpen) return;
    if (event.target.closest && event.target.closest('#pp-speed-menu, #pp-speed')) return;
    state.menuOpen = false;
    updateUi();
  });

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement !== root) {
      root.style.top = '';
      root.style.left = '';
      root.style.width = '';
      root.style.height = '';
    }
    updateUi();
    schedulePosition();
  });

  window.addEventListener(
    'scroll',
    () => {
      if (state.mode === 'docked') schedulePosition();
    },
    { passive: true },
  );
  window.addEventListener('resize', () => {
    if (state.mode === 'docked') schedulePosition();
  });

  function isShortcutBlocked(event) {
    const target = event.target;
    if (target instanceof HTMLElement) {
      if (
        target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
      ) {
        return true;
      }
    }
    if (ctx.shortcutsBlocked?.()) return true;
    return false;
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (ctx.shortcutsBlocked?.()) return;
    if (!state.current || state.mode === 'closed') return;
    if (isShortcutBlocked(event)) return;
    const target = event.target instanceof Element ? event.target : null;
    const key = event.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;

    // Let Space/Enter activate a focused button or link normally.
    if ((key === ' ' || key === 'Enter') && target?.closest('button, a')) return;
    if (key === '?' || key === '/') return;

    if (key === ' ' || lower === 'k') {
      event.preventDefault();
      togglePlay();
    } else if (lower === 'j') {
      event.preventDefault();
      seekBy(-10);
    } else if (lower === 'l') {
      event.preventDefault();
      seekBy(10);
    } else if (key === 'ArrowLeft') {
      event.preventDefault();
      seekBy(-5);
    } else if (key === 'ArrowRight') {
      event.preventDefault();
      seekBy(5);
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      changeVolume(5);
    } else if (key === 'ArrowDown') {
      event.preventDefault();
      changeVolume(-5);
    } else if (lower === 'm') {
      event.preventDefault();
      toggleMute();
    } else if (lower === 'f') {
      event.preventDefault();
      toggleFullscreen();
    } else if (lower === 't') {
      event.preventDefault();
      toggleTheater();
    } else if (lower === 'i') {
      event.preventDefault();
      toggleMini();
    } else if (lower === 'c') {
      event.preventDefault();
      void toggleCaptions();
    } else if (/^[0-9]$/.test(key)) {
      event.preventDefault();
      seekToRatio(Number(key) / 10);
    } else if (key === '<' || (key === ',' && event.shiftKey)) {
      event.preventDefault();
      adjustSpeed(-1);
    } else if (key === '>' || (key === '.' && event.shiftKey)) {
      event.preventDefault();
      adjustSpeed(1);
    } else if (key === 'Escape') {
      if (state.menuOpen) {
        state.menuOpen = false;
        updateUi();
      } else if (state.mode === 'mini' && document.fullscreenElement !== root) {
        event.preventDefault();
        expand();
      }
    }
  });

  function handleNativeMediaAction(action, value) {
    if (!state.current || state.mode === 'closed') return;
    if (action === 'play') playMedia();
    else if (action === 'pause') pauseMedia();
    else if (action === 'toggle') togglePlay();
    else if (action === 'next') playNext();
    else if (action === 'restart') {
      if (state.ended) replay();
      else seekTo(0);
    } else if (action === 'seek' && Number.isFinite(Number(value))) {
      seekTo(Number(value) / 1000);
    } else if (action === 'seekBy' && Number.isFinite(Number(value))) {
      seekBy(Number(value) / 1000);
    } else if (action === 'close') closePlayer();
  }

  window.__beforetubeMediaControl = handleNativeMediaAction;
  installWebMediaHandlers();

  // Initialize visible control values once.
  volumeEl.value = String(Math.round(state.volume));
  root.classList.add('pp--paused');

  return {
    openVideo,
    enterMini,
    expand,
    close: closePlayer,
    toggleMini,
    togglePlay,
    seekBy,
    seekToRatio,
    toggleTheater,
    setTheater,
    toggleFullscreen,
    replay,
    refreshUpNext() {
      updateNextButton();
      if (state.ended) renderEndOverlay();
      publishMediaState({ force: true });
    },
    refreshEndOverlay() {
      if (state.ended) renderEndOverlay();
    },
    hideEndOverlay,
    currentId() {
      return state.current?.id || null;
    },
    currentVideo() {
      return state.current;
    },
    isOpen() {
      return state.mode !== 'closed' && Boolean(state.current);
    },
    mode() {
      return state.mode;
    },
    updatePosition: schedulePosition,
  };
}
