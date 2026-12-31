// In-app APK update UI and bridge glue, shared by the main app shell and the
// standalone /android page. The Java AppUpdater does the GitHub check, the
// checksum-verified download and the PackageInstaller handoff; this module only
// renders its state and forwards button taps over the BeforeTubeAndroid bridge.

import { icon } from './icons.js';
import { esc } from './utils.js';

const STATES = new Set([
  'idle',
  'checking',
  'available',
  'up-to-date',
  'downloading',
  'verifying',
  'confirming',
  'installed',
  'permission-required',
  'error',
]);
const AUTO_CHECK_KEY = 'beforetube.v2.updateAutoCheck';
const NOTIFIED_KEY = 'beforetube.v2.updateNotified';
const AUTO_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const VERSION_RE = /^\d+(\.\d+){1,3}$/;

export function isAndroidApp() {
  return / BeforeTubeAndroid\//.test(navigator.userAgent || '');
}

export function hasNativeUpdater() {
  if (!isAndroidApp()) return false;
  const bridge = window.BeforeTubeAndroid;
  return Boolean(
    bridge &&
      typeof bridge.getUpdateState === 'function' &&
      typeof bridge.checkForAppUpdate === 'function' &&
      typeof bridge.downloadAppUpdate === 'function' &&
      typeof bridge.cancelAppUpdate === 'function' &&
      typeof bridge.openInstallPermission === 'function',
  );
}

function cleanVersion(value) {
  const text = typeof value === 'string' ? value.trim().replace(/^v/i, '') : '';
  return VERSION_RE.test(text) ? text : '';
}

function nonNegative(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Compares dotted numeric versions; returns >0 when a is newer than b. */
function compareVersions(a, b) {
  const left = String(a).replace(/^v/i, '').split('.');
  const right = String(b).replace(/^v/i, '').split('.');
  const count = Math.max(left.length, right.length);
  for (let i = 0; i < count; i += 1) {
    const x = Number.parseInt(left[i] || '0', 10) || 0;
    const y = Number.parseInt(right[i] || '0', 10) || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export function normalizeUpdateState(input, fallback = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const pick = (key) => (raw[key] !== undefined ? raw[key] : fallback[key]);
  const pickString = (key) => {
    const value = pick(key);
    return typeof value === 'string' ? value : '';
  };
  let state = pickString('state');
  if (!STATES.has(state)) state = 'idle';
  let releaseUrl = pickString('releaseUrl');
  if (!releaseUrl.startsWith('https://github.com/')) releaseUrl = '';
  const rawProgress = Number(pick('progress'));
  const progress = Number.isFinite(rawProgress)
    ? Math.max(0, Math.min(100, Math.round(rawProgress)))
    : 0;
  const checkedAtRaw = Number(pick('checkedAt'));
  const message = pickString('message').slice(0, 400);
  return {
    state,
    message,
    currentVersion: cleanVersion(pick('currentVersion')),
    latestVersion: cleanVersion(pick('latestVersion')),
    updateAvailable: Boolean(pick('updateAvailable')),
    releaseUrl,
    sizeBytes: nonNegative(pick('sizeBytes')),
    bytesDownloaded: nonNegative(pick('bytesDownloaded')),
    progress,
    canInstall: Boolean(pick('canInstall')),
    checkedAt: Number.isFinite(checkedAtRaw) && checkedAtRaw > 0 ? checkedAtRaw : 0,
  };
}

export function formatBytes(value) {
  const n = nonNegative(value);
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function progressLabel(u) {
  const parts = [];
  if (u.progress > 0) parts.push(`${u.progress}%`);
  const total = formatBytes(u.sizeBytes);
  const done = formatBytes(u.bytesDownloaded);
  if (done && total) parts.push(`${done} of ${total}`);
  else if (done) parts.push(done);
  else if (total) parts.push(total);
  return parts.join(' · ') || 'Starting download…';
}

export function patchAppUpdateProgress(root, raw) {
  if (!root) return;
  const u = normalizeUpdateState(raw);
  const bar = root.querySelector('[data-update-progress-bar]');
  if (bar) bar.style.width = `${u.progress}%`;
  const rail = root.querySelector('[role="progressbar"]');
  if (rail) rail.setAttribute('aria-valuenow', String(u.progress));
  const text = root.querySelector('[data-update-progress-text]');
  if (text) text.textContent = progressLabel(u);
}

function progressHtml(u) {
  return `<div class="app-update__progress">
    <div class="app-update__bar" role="progressbar" aria-label="Update download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${u.progress}">
      <span data-update-progress-bar style="width:${u.progress}%"></span>
    </div>
    <div class="app-update__progress-meta">
      <span data-update-progress-text>${esc(progressLabel(u))}</span>
      <span>Keep BeforeTube open</span>
    </div>
  </div>`;
}

function releaseLinkHtml(u) {
  if (!u.releaseUrl) return '';
  return `<a class="app-update__link" href="${esc(u.releaseUrl)}">Release notes on GitHub ${icon('external', 13)}</a>`;
}

/** Renders the state-dependent body inside the update card or modal. */
export function appUpdateBodyHtml(raw) {
  const u = normalizeUpdateState(raw);
  const current = u.currentVersion ? `v${esc(u.currentVersion)}` : 'this build';
  const latest = u.latestVersion ? `v${esc(u.latestVersion)}` : '';
  const size = formatBytes(u.sizeBytes);
  let status = '';
  let actions = '';

  switch (u.state) {
    case 'checking':
      status = `<div class="app-update__working"><span class="app-update__spinner" aria-hidden="true"></span><span>Checking GitHub Releases…</span></div>`;
      break;
    case 'available':
      status = `<div class="app-update__notice app-update__notice--ready">
        ${icon('download', 18)}
        <div>
          <strong>BeforeTube ${latest || 'update'} is ready to install</strong>
          <p>${size ? `${esc(size)} download` : 'Signed APK'} · verified against the published SHA-256 before Android installs it.</p>
        </div>
      </div>`;
      actions = `<button class="btn btn--primary" type="button" data-update-action="download">${icon('download', 16)} Download &amp; install</button>
        <button class="btn btn--ghost" type="button" data-update-action="check">${icon('refresh', 15)} Check again</button>
        ${releaseLinkHtml(u)}`;
      break;
    case 'up-to-date':
      status = `<div class="app-update__notice app-update__notice--ok">
        ${icon('check', 18)}
        <div>
          <strong>You’re up to date</strong>
          <p>${u.currentVersion ? `No newer release than ${current} is available.` : 'No newer release is available.'}</p>
        </div>
      </div>`;
      actions = `<button class="btn btn--ghost" type="button" data-update-action="check">${icon('refresh', 15)} Check again</button>
        ${releaseLinkHtml(u)}`;
      break;
    case 'downloading':
      status = `<div class="app-update__working"><span class="app-update__spinner" aria-hidden="true"></span><span>Downloading BeforeTube ${latest || 'update'}…</span></div>`;
      status += progressHtml(u);
      actions = `<button class="btn btn--ghost" type="button" data-update-action="cancel">Cancel</button>`;
      break;
    case 'verifying':
      status = `<div class="app-update__working"><span class="app-update__spinner" aria-hidden="true"></span><span>Verifying the update’s SHA-256 checksum…</span></div>`;
      break;
    case 'confirming':
      status = `<div class="app-update__working">${icon('smartphone', 18)}<span>Finish the install in Android’s installer…</span></div>
        <p class="app-update__text">Android asks you to confirm this update once. Your accounts, playlists and history stay on the device.</p>`;
      break;
    case 'permission-required':
      status = `<div class="app-update__notice app-update__notice--warn">
        ${icon('shield', 18)}
        <div>
          <strong>Allow BeforeTube to install updates</strong>
          <p>${esc(u.message || 'Turn on “Allow from this source” in Android settings, then come back — the update continues automatically.')}</p>
        </div>
      </div>`;
      actions = `<button class="btn btn--primary" type="button" data-update-action="permission">${icon('external', 15)} Open Android settings</button>`;
      break;
    case 'installed':
      status = `<div class="app-update__notice app-update__notice--ok">
        ${icon('check', 18)}
        <div>
          <strong>Update installed</strong>
          <p>${esc(u.message || 'Reopen BeforeTube to use the new version.')}</p>
        </div>
      </div>`;
      break;
    case 'error':
      status = `<div class="app-update__notice app-update__notice--error" role="alert">
        ${icon('alert', 18)}
        <div>
          <strong>The update didn’t finish</strong>
          <p>${esc(u.message || 'The update couldn’t be completed. Please try again.')}</p>
        </div>
      </div>`;
      actions = `<button class="btn btn--primary" type="button" data-update-action="download">${icon('refresh', 15)} Try again</button>
        ${u.releaseUrl ? releaseLinkHtml(u) : ''}`;
      break;
    default:
      status = `<p class="app-update__text">Check GitHub Releases for a newer signed BeforeTube APK. You won’t need a browser or a file manager.</p>`;
      actions = `<button class="btn btn--primary" type="button" data-update-action="check">${icon('refresh', 15)} Check for updates</button>
        ${releaseLinkHtml(u)}`;
      break;
  }

  const showLatest = latest && compareVersions(latest, current) > 0;
  return `
    <div class="app-update__versions">
      <div><small>Installed</small><strong>${current}</strong></div>
      ${showLatest ? `<div><small>Latest release</small><strong>${latest}</strong></div>` : ''}
    </div>
    <div class="app-update__status">${status}</div>
    ${actions ? `<div class="app-update__actions">${actions}</div>` : ''}
    <p class="app-update__note">${icon('shield', 14)}<span>Updates come only from the official GitHub Releases page. BeforeTube verifies the APK’s SHA-256 checksum, then hands it to Android’s installer; nothing installs without your confirmation, and your library is kept.</span></p>`;
}

export function appUpdateModalHtml(raw) {
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal app-update-modal" role="dialog" aria-modal="true" aria-labelledby="app-update-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="modal__mark">${icon('refresh', 22)}</div>
    <div class="eyebrow">BEFORETUBE FOR ANDROID</div>
    <h2 class="modal__title" id="app-update-title">App update</h2>
    <div id="app-update-body" class="app-update">${appUpdateBodyHtml(raw)}</div>
    <div class="modal__actions">
      <button class="btn btn--ghost" type="button" data-action="close-modal">Close</button>
    </div>
  </div>`;
}

export function runUpdateAction(updater, action) {
  if (!updater) return false;
  if (action === 'check') updater.check();
  else if (action === 'download') updater.download();
  else if (action === 'cancel') updater.cancel();
  else if (action === 'permission') updater.permission();
  else return false;
  return true;
}

/** Click delegation for containers whose innerHTML is re-rendered. */
export function bindUpdateActions(root, updater) {
  if (!root || !updater) return () => {};
  const onClick = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest('[data-update-action]');
    if (!button || !root.contains(button)) return;
    event.preventDefault();
    runUpdateAction(updater, button.dataset.updateAction);
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}

export function shouldNotifyUpdate(version) {
  const clean = cleanVersion(version);
  if (!clean) return false;
  try {
    if (localStorage.getItem(NOTIFIED_KEY) === clean) return false;
    localStorage.setItem(NOTIFIED_KEY, clean);
    return true;
  } catch {
    return true;
  }
}

export function createAndroidUpdater({ onUpdate, onTransition } = {}) {
  const bridge = window.BeforeTubeAndroid;
  let state = normalizeUpdateState({});
  let connected = false;

  function accept(payload) {
    const prev = state;
    const next = normalizeUpdateState(payload, prev);
    state = next;
    if (typeof onUpdate === 'function') {
      try {
        onUpdate(next, prev);
      } catch {
        // A rendering problem must not break the bridge callback.
      }
    }
    if (
      typeof onTransition === 'function' &&
      (prev.state !== next.state ||
        prev.updateAvailable !== next.updateAvailable ||
        prev.latestVersion !== next.latestVersion)
    ) {
      try {
        onTransition(next, prev);
      } catch {
        // Same as above.
      }
    }
  }

  function call(method, ...args) {
    try {
      if (bridge && typeof bridge[method] === 'function') return bridge[method](...args);
    } catch {
      // The WebView bridge goes away with the Activity; ignore late calls.
    }
    return undefined;
  }

  function sync() {
    if (!connected) return;
    try {
      const raw = call('getUpdateState');
      if (typeof raw === 'string' && raw) accept(JSON.parse(raw));
      else if (raw && typeof raw === 'object') accept(raw);
    } catch {
      // Keep the last known state when the snapshot can't be parsed.
    }
  }

  return {
    getState() {
      return state;
    },
    setup() {
      if (connected || !hasNativeUpdater()) return false;
      connected = true;
      window.__beforetubeUpdateEvent = (payload) => {
        accept(payload && typeof payload === 'object' ? payload : {});
      };
      sync();
      return true;
    },
    sync,
    check() {
      call('checkForAppUpdate');
    },
    download() {
      call('downloadAppUpdate');
    },
    cancel() {
      call('cancelAppUpdate');
    },
    permission() {
      call('openInstallPermission');
    },
    autoCheck(intervalMs = AUTO_CHECK_INTERVAL_MS) {
      if (!connected || state.state !== 'idle') return false;
      let due = true;
      try {
        const last = Number(localStorage.getItem(AUTO_CHECK_KEY) || 0);
        due = !Number.isFinite(last) || Date.now() - last >= intervalMs;
        if (due) localStorage.setItem(AUTO_CHECK_KEY, String(Date.now()));
      } catch {
        due = true;
      }
      if (!due) return false;
      call('checkForAppUpdate');
      return true;
    },
  };
}
