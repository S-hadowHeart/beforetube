// Static-ish page templates, shared state panels, and modal dialogs.

import { icon } from './icons.js';
import { esc, resultsHref, channelsHref } from './utils.js';

export function statePanelHtml({
  iconName = 'alert',
  tone = '',
  eyebrow = '',
  title = '',
  text = '',
  actions = '',
  footnote = '',
}) {
  return `
  <div class="state-panel ${tone ? `state-panel--${tone}` : ''}">
    <div class="state-icon ${tone ? `state-icon--${tone}` : ''}">${icon(iconName, 28)}</div>
    ${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ''}
    <h1 class="state-title">${title}</h1>
    <p class="state-text">${text}</p>
    ${actions ? `<div class="state-actions">${actions}</div>` : ''}
    ${footnote ? `<p class="state-footnote">${footnote}</p>` : ''}
  </div>`;
}

export function aboutHtml() {
  return `
  <div class="page about-page">
    <header class="about-hero">
      <div class="eyebrow">${icon('archive', 14)} ABOUT THE CUTOFF</div>
      <h1 class="page-title about-title">YouTube, frozen just before <span class="text-accent">Nov 30, 2022.</span></h1>
      <p class="about-lead">BeforeTube is a YouTube-style viewer with one hard rule: <strong>nothing published on or after November 30, 2022 is shown.</strong> Not in the home feed, not in search, not in suggestions, not on channel pages — and not even through a direct link.</p>
      <div class="about-actions">
        <a class="btn btn--primary" href="#/">${icon('play', 17)} Explore the archive</a>
        <button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Start searching</button>
        <button class="btn btn--ghost" type="button" data-action="open-help">${icon('keyboard', 17)} Keyboard shortcuts</button>
      </div>
      <div class="about-timeline" aria-hidden="true">
        <span class="about-timeline__start">2005 · first video</span>
        <span class="about-timeline__bar"><i></i></span>
        <span class="about-timeline__end">${icon('lock', 13)} Nov 30, 2022 · cutoff</span>
      </div>
    </header>

    <section class="about-grid" aria-label="How BeforeTube works">
      <article class="info-card">
        <div class="info-card__icon">${icon('search', 22)}</div>
        <h2>Search is live, not a list</h2>
        <p>Every search goes out to YouTube in real time. Search videos or switch to the Channels tab to find creators, then open a channel to browse its archive. There is no fixed catalogue of results.</p>
      </article>
      <article class="info-card">
        <div class="info-card__icon info-card__icon--green">${icon('calendar', 22)}</div>
        <h2>Every date gets checked</h2>
        <p>Search snippets that are obviously newer are dropped right away. Everything else has its real publish date fetched from YouTube. Anything dated Nov 30, 2022 or later is removed — and anything whose date can’t be verified is hidden.</p>
      </article>
      <article class="info-card">
        <div class="info-card__icon info-card__icon--amber">${icon('lock', 22)}</div>
        <h2>Direct links are blocked too</h2>
        <p>Open the URL of a newer video and the server refuses to return it. You get an explanation instead of an embed. Live broadcasts are blocked as well because they change in real time.</p>
      </article>
      <article class="info-card">
        <div class="info-card__icon info-card__icon--blue">${icon('archive', 22)}</div>
        <h2>Channels are walked from the oldest upload</h2>
        <p>A channel page follows YouTube’s oldest-first sort and checks every upload in order. The walk stops at the first verified upload published on or after Nov 30, 2022, so nothing newer can leak in.</p>
      </article>
      <article class="info-card">
        <div class="info-card__icon info-card__icon--pink">${icon('bookmark', 22)}</div>
        <h2>A library that stays yours</h2>
        <p>Playlists, likes, history with resume points, and channel subscriptions are saved in a local account on this machine or as a guest in this browser. Guest saves merge into your account when you sign in. No Google login, no email.</p>
      </article>
      <article class="info-card">
        <div class="info-card__icon info-card__icon--green">${icon('miniplayer', 22)}</div>
        <h2>A real player, off the clock</h2>
        <p>Playback uses YouTube’s official embed with BeforeTube’s own controls: seek, volume, speed, captions, theater and fullscreen. Press <kbd>I</kbd> for the corner miniplayer and keep watching while you browse.</p>
      </article>
    </section>

    <section class="how-card">
      <div class="eyebrow">THE RULE, IN DETAIL</div>
      <h2>How the cutoff is enforced</h2>
      <ol class="how-steps">
        <li>
          <span class="how-num">01</span>
          <div><strong>Search YouTube for your words.</strong><p>Results are fetched live with YouTube’s own web search. Sorting by relevance, view count or rating still passes through the same filter. Channel search returns creator pages whose upload archives are date-verified separately.</p></div>
        </li>
        <li>
          <span class="how-num">02</span>
          <div><strong>Read each video’s publish date.</strong><p>BeforeTube checks YouTube’s video metadata for the real publish date, then caches it so repeat visits are fast. A candidate with no verifiable date fails closed and never appears.</p></div>
        </li>
        <li>
          <span class="how-num">03</span>
          <div><strong>Keep only dates before Nov 30, 2022.</strong><p>November 29 is in. November 30 is out. The same check runs on search, the home feed, related videos, channel archives, your saved library, and every direct watch link.</p></div>
        </li>
      </ol>
      <div class="cutoff-compare">
        <div class="cutoff-compare__item cutoff-compare__item--in">${icon('check', 17)}<span><strong>Nov 29, 2022</strong>Included</span></div>
        <div class="cutoff-compare__arrow">${icon('arrowRight', 18)}</div>
        <div class="cutoff-compare__item cutoff-compare__item--out">${icon('lock', 17)}<span><strong>Nov 30, 2022</strong>Filtered out</span></div>
      </div>
    </section>

    <section class="about-note">
      ${icon('info', 18)}
      <div>
        <h3>Worth knowing</h3>
        <p>The cutoff applies to publish dates. Titles, view counts, descriptions and channel headers are pulled from YouTube today, so a creator may have edited a title or description after 2022. Videos stream through YouTube’s official embed. Comments and YouTube’s own end-screen suggestions are hidden, and BeforeTube shows its own verified up-next list instead. Accounts and libraries live only on the machine running this app and are not affiliated with YouTube.</p>
      </div>
    </section>

    <section class="about-note about-note--project">
      ${icon('sparkles', 18)}
      <div>
        <h3>Open source, installable, self-hostable</h3>
        <p>BeforeTube is free and open source under the MIT license. Install it as an app straight from your browser, grab the self-contained Android app (it bundles its own server and works without any hosting), or run the zero-dependency Node.js server yourself.</p>
        <div class="about-actions">
          <a class="btn btn--ghost" href="/about">${icon('info', 16)} Project page</a>
          <a class="btn btn--ghost" href="/android">${icon('smartphone', 16)} Android app</a>
          <a class="btn btn--ghost" href="/privacy">${icon('shield', 16)} Privacy</a>
        </div>
      </div>
    </section>
  </div>`;
}

const LANDING_SUGGESTIONS = [
  'lofi hip hop',
  'minecraft',
  'cooking recipes',
  'space documentary',
  'comedy sketches',
  'olympics',
  'javascript tutorial',
  'retro tech',
  'quantum physics',
  'home workout',
];

export function searchLandingHtml() {
  return `
  <div class="page search-landing">
    <div class="state-panel state-panel--wide">
      <div class="state-icon">${icon('search', 28)}</div>
      <div class="eyebrow">SEARCH THE ARCHIVE</div>
      <h1 class="state-title">What do you want to watch?</h1>
      <p class="state-text">Type anything in the search bar. BeforeTube searches YouTube live, checks each video’s publish date, and hides everything dated November 30, 2022 or later. After searching, switch to the <strong>Channels</strong> tab to find creators and their pre-cutoff uploads. Try one of these:</p>
      <div class="suggestion-chips">
        ${LANDING_SUGGESTIONS.map(
          (s) => `<a class="chip" href="${resultsHref(s, 'relevance')}">${icon('search', 14)}<span>${esc(s)}</span></a>`,
        ).join('')}
      </div>
    </div>
  </div>`;
}

export function notFoundHtml() {
  return `
  <div class="page">
    ${statePanelHtml({
      iconName: 'compass',
      eyebrow: '404 · LOST IN THE ARCHIVE',
      title: 'This page does not exist.',
      text: 'The link may be old or mistyped. The videos, however, are very deliberately old.',
      actions: `<a class="btn btn--primary" href="#/">${icon('home', 17)} Back to the archive</a><button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Search instead</button>`,
    })}
  </div>`;
}

export function notFoundCategoryHtml() {
  return `
  <div class="page">
    ${statePanelHtml({
      iconName: 'compass',
      eyebrow: 'CATEGORY NOT FOUND',
      title: 'That shelf is not in the archive.',
      text: 'Pick a category from the row below or head back to the home feed.',
      actions: `<a class="btn btn--primary" href="#/">${icon('home', 17)} Back to home</a>`,
    })}
  </div>`;
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

export function authModalHtml({
  mode = 'signin',
  error = '',
  busy = false,
  guestHasData = false,
  username = '',
} = {}) {
  const isRegister = mode === 'register';
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="modal__mark">${icon(isRegister ? 'userPlus' : 'user', 22)}</div>
    <div class="eyebrow">${isRegister ? 'NEW LOCAL ACCOUNT' : 'YOUR ARCHIVE ACCOUNT'}</div>
    <h2 class="modal__title" id="auth-title">${isRegister ? 'Create your account' : 'Welcome back'}</h2>
    <p class="modal__lead">Accounts live only on this machine, in BeforeTube’s own local database. No email, no Google login, nothing sent to YouTube.</p>
    <div class="auth-tabs" role="tablist" aria-label="Account mode">
      <button type="button" role="tab" class="auth-tab${!isRegister ? ' is-active' : ''}" aria-selected="${!isRegister}" data-action="auth-mode" data-mode="signin">Sign in</button>
      <button type="button" role="tab" class="auth-tab${isRegister ? ' is-active' : ''}" aria-selected="${isRegister}" data-action="auth-mode" data-mode="register">Create account</button>
    </div>
    <form id="auth-form" class="auth-form" novalidate>
      <label class="field">
        <span class="field__label">Username</span>
        <input class="input" id="auth-username" name="username" type="text" autocomplete="username" required minlength="3" maxlength="24" spellcheck="false" autocapitalize="none" placeholder="e.g. archivefan" value="${esc(username)}" data-autofocus>
        <span class="field__hint">3–24 characters: letters, numbers, dot, dash or underscore.</span>
      </label>
      ${
        isRegister
          ? `<label class="field">
               <span class="field__label">Display name <em>optional</em></span>
               <input class="input" name="displayName" type="text" maxlength="40" autocomplete="nickname" placeholder="How your name appears">
             </label>`
          : ''
      }
      <label class="field">
        <span class="field__label">Password</span>
        <input class="input" name="password" type="password" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required minlength="8" maxlength="128" placeholder="${isRegister ? 'At least 8 characters' : 'Your password'}">
      </label>
      ${error ? `<div class="form-error" role="alert">${icon('alert', 15)}<span>${esc(error)}</span></div>` : ''}
      ${
        guestHasData
          ? `<p class="form-note">${icon('info', 14)}<span>Guest saves in this browser will be merged into this account when you ${isRegister ? 'create it' : 'sign in'}. Nothing is lost.</span></p>`
          : ''
      }
      <button class="btn btn--primary btn--block" type="submit" ${busy ? 'disabled' : ''}>${
        busy
          ? `<span class="spinner" aria-hidden="true"></span> ${isRegister ? 'Creating account…' : 'Signing in…'}`
          : `${icon(isRegister ? 'userPlus' : 'logOut', 17)} ${isRegister ? 'Create account' : 'Sign in'}`
      }</button>
    </form>
    <p class="modal__fineprint">${icon('lock', 13)} Passwords are hashed with scrypt. Sessions live in an HttpOnly cookie.</p>
  </div>`;
}

export function saveModalHtml({
  videoId,
  title = '',
  playlists = [],
  error = '',
  newNameError = '',
  busy = false,
  isGuest = false,
} = {}) {
  const rows = playlists
    .map((p) => {
      const checked = Array.isArray(p.videoIds) && p.videoIds.includes(videoId);
      const count = Array.isArray(p.videoIds) ? p.videoIds.length : 0;
      return `<label class="save-row${checked ? ' is-checked' : ''}">
        <input type="checkbox" data-save-playlist="${esc(p.id)}" ${checked ? 'checked' : ''} ${busy ? 'disabled' : ''}>
        <span class="save-row__icon">${icon(p.isDefault ? 'clock' : 'list', 17)}</span>
        <span class="save-row__text"><strong>${esc(p.name)}</strong><small>${count} video${count === 1 ? '' : 's'}</small></span>
        <span class="save-row__check">${icon('check', 15)}</span>
      </label>`;
    })
    .join('');
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal save-modal" role="dialog" aria-modal="true" aria-labelledby="save-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="eyebrow">${icon('bookmark', 14)} SAVE TO PLAYLIST</div>
    <h2 class="modal__title" id="save-title">Where should it go?</h2>
    ${title ? `<p class="modal__lead">${esc(title)}</p>` : ''}
    <div class="save-list" role="group" aria-label="Your playlists">${rows || '<p class="save-empty">No playlists yet — create one below.</p>'}</div>
    ${error ? `<div class="form-error" role="alert">${icon('alert', 15)}<span>${esc(error)}</span></div>` : ''}
    <form id="save-new-playlist-form" class="save-new" novalidate>
      <input class="input" id="save-new-name" name="name" type="text" maxlength="60" placeholder="New playlist name…" autocomplete="off" aria-label="New playlist name">
      <button class="btn btn--ghost btn--small" type="submit" ${busy ? 'disabled' : ''}>${icon('plus', 15)} Create &amp; add</button>
    </form>
    ${newNameError ? `<div class="form-error" role="alert">${icon('alert', 15)}<span>${esc(newNameError)}</span></div>` : ''}
    <p class="modal__fineprint">${
      isGuest
        ? `${icon('info', 13)} Guest library: this stays in this browser. <button class="link-btn" type="button" data-action="open-auth">Sign in</button> to keep it under an account.`
        : `${icon('check', 13)} Changes save immediately to your account on this machine.`
    }</p>
  </div>`;
}

export function playlistFormModalHtml({
  mode = 'create',
  name = '',
  error = '',
  busy = false,
} = {}) {
  const renaming = mode === 'rename';
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal playlist-modal" role="dialog" aria-modal="true" aria-labelledby="playlist-form-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="modal__mark">${icon(renaming ? 'edit' : 'plus', 22)}</div>
    <div class="eyebrow">${renaming ? 'RENAME PLAYLIST' : 'NEW PLAYLIST'}</div>
    <h2 class="modal__title" id="playlist-form-title">${renaming ? 'Give it a new name' : 'Name your playlist'}</h2>
    <form id="playlist-form" class="auth-form" novalidate>
      <label class="field">
        <span class="field__label">Playlist name</span>
        <input class="input" id="playlist-name" name="name" type="text" maxlength="60" autocomplete="off" placeholder="e.g. Weekend watchlist" value="${esc(name)}" data-autofocus>
      </label>
      ${error ? `<div class="form-error" role="alert">${icon('alert', 15)}<span>${esc(error)}</span></div>` : ''}
      <div class="modal__actions">
        <button class="btn btn--ghost" type="button" data-action="close-modal">Cancel</button>
        <button class="btn btn--primary" type="submit" ${busy ? 'disabled' : ''}>${
          busy
            ? '<span class="spinner" aria-hidden="true"></span> Saving…'
            : `${icon(renaming ? 'check' : 'plus', 16)} ${renaming ? 'Save name' : 'Create playlist'}`
        }</button>
      </div>
    </form>
  </div>`;
}

export function deletePlaylistModalHtml({ name = '', error = '', busy = false } = {}) {
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="modal__mark modal__mark--danger">${icon('trash', 22)}</div>
    <div class="eyebrow">DELETE PLAYLIST</div>
    <h2 class="modal__title" id="delete-title">Delete “${esc(name)}”?</h2>
    <p class="modal__lead">The playlist is removed from your library. The videos themselves stay in the archive and are not deleted.</p>
    ${error ? `<div class="form-error" role="alert">${icon('alert', 15)}<span>${esc(error)}</span></div>` : ''}
    <div class="modal__actions">
      <button class="btn btn--ghost" type="button" data-action="close-modal" data-autofocus>Keep playlist</button>
      <button class="btn btn--danger" type="button" data-action="confirm-delete-playlist" ${busy ? 'disabled' : ''}>${
        busy ? '<span class="spinner" aria-hidden="true"></span> Deleting…' : `${icon('trash', 16)} Delete playlist`
      }</button>
    </div>
  </div>`;
}

const SHORTCUTS = [
  { keys: ['Space', 'K'], label: 'Play or pause' },
  { keys: ['J'], label: 'Step back 10 seconds' },
  { keys: ['L'], label: 'Step forward 10 seconds' },
  { keys: ['←', '→'], label: 'Step back / forward 5 seconds' },
  { keys: ['↑', '↓'], label: 'Volume up / down' },
  { keys: ['0', '–', '9'], label: 'Jump to 0%–90% of the video' },
  { keys: ['M'], label: 'Mute or unmute' },
  { keys: ['F'], label: 'Fullscreen on or off' },
  { keys: ['T'], label: 'Theater mode on or off' },
  { keys: ['I'], label: 'Miniplayer: shrink to the corner, or expand it again' },
  { keys: ['C'], label: 'Captions on or off (when available)' },
  { keys: ['<', '>'], label: 'Playback speed down or up (Shift + comma / period)' },
  { keys: ['Esc'], label: 'Exit fullscreen, close a menu, or expand the miniplayer' },
  { keys: ['/'], label: 'Focus the search bar' },
  { keys: ['?'], label: 'Open this shortcut list' },
];

export function helpModalHtml() {
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="modal__mark">${icon('keyboard', 22)}</div>
    <div class="eyebrow">PLAYER &amp; SITE SHORTCUTS</div>
    <h2 class="modal__title" id="help-title">Keyboard shortcuts</h2>
    <p class="modal__lead">Shortcuts are ignored while you’re typing in a field. Click the player or anywhere on the page first, then use these keys.</p>
    <div class="shortcut-list">
      ${SHORTCUTS.map(
        (row) => `<div class="shortcut-row">
          <span class="shortcut-row__keys">${row.keys.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>
          <span class="shortcut-row__label">${esc(row.label)}</span>
        </div>`,
      ).join('')}
    </div>
    <div class="help-note">${icon('miniplayer', 16)}<span><strong>Miniplayer tip:</strong> press <kbd>I</kbd> on a watch page, or just click any other link — playback keeps going in the corner. Press <kbd>I</kbd> again (or <kbd>Esc</kbd>) to bring it back.</span></div>
  </div>`;
}

function installStepsHtml(platform) {
  if (platform === 'ios') {
    return `<ol class="install-steps">
      <li><span class="install-steps__n">1</span><div><strong>Open this page in Safari.</strong><p>On iPhone and iPad, “Add to Home Screen” lives in Safari’s share menu. If you’re in another browser or an in-app browser, open the page in Safari first.</p></div></li>
      <li><span class="install-steps__n">2</span><div><strong>Tap the Share button.</strong><p>It’s the square with an upward arrow in the toolbar${icon('share', 15)}.</p></div></li>
      <li><span class="install-steps__n">3</span><div><strong>Choose “Add to Home Screen”.</strong><p>Scroll the share sheet if needed, then tap <strong>Add</strong>. BeforeTube gets its own icon and opens full-screen.</p></div></li>
    </ol>`;
  }
  if (platform === 'android') {
    return `<ol class="install-steps">
      <li><span class="install-steps__n">1</span><div><strong>Use Chrome (or another Chromium browser).</strong><p>Tap the <strong>⋮</strong> menu in the top-right corner.</p></div></li>
      <li><span class="install-steps__n">2</span><div><strong>Tap “Install app” or “Add to Home screen”.</strong><p>Chrome may show a small install icon in the address bar instead. If you only see “Add to Home screen”, that still works as a shortcut.</p></div></li>
      <li><span class="install-steps__n">3</span><div><strong>Or install the full Android app.</strong><p>The Android app is completely self-contained: it bundles its own BeforeTube server, so no hosting is needed and it works on any Wi-Fi or mobile connection.</p><a class="btn btn--ghost btn--small" href="/android">Get the Android app</a></div></li>
    </ol>`;
  }
  if (platform === 'desktop') {
    return `<ol class="install-steps">
      <li><span class="install-steps__n">1</span><div><strong>Look for the install icon in the address bar.</strong><p>In Chrome or Edge it looks like a small monitor with a down arrow, at the right end of the address bar.</p></div></li>
      <li><span class="install-steps__n">2</span><div><strong>Or use the browser menu.</strong><p><strong>Chrome:</strong> ⋮ → Cast, save and share → Install page as app.<br><strong>Edge:</strong> … → Apps → Install this site as an app.</p></div></li>
      <li><span class="install-steps__n">3</span><div><strong>Launch it like any other app.</strong><p>BeforeTube opens in its own window without browser tabs. On Android, you can also install the self-contained Android app instead.</p><a class="btn btn--ghost btn--small" href="/android">Android app</a></div></li>
    </ol>`;
  }
  return `<p class="modal__lead">Open BeforeTube in Chrome, Edge, or Safari (iPhone/iPad) to install it. The browser’s menu will offer <strong>Install app</strong> or <strong>Add to Home Screen</strong>.</p>`;
}

export function installModalHtml({ platform = 'desktop', secure = true } = {}) {
  const insecure = !secure
    ? `<div class="help-note install-warn">${icon('alert', 16)}<span><strong>This page isn’t on HTTPS.</strong> Browsers only allow installing a web app from HTTPS addresses (or <code>localhost</code> for testing). A self-hosted copy needs a domain with HTTPS; the Android app has no such requirement.</span></div>`
    : '';
  return `
  <div class="modal-backdrop" data-action="close-modal" aria-hidden="true"></div>
  <div class="modal install-modal" role="dialog" aria-modal="true" aria-labelledby="install-title">
    <button class="modal__close" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button>
    <div class="modal__mark">${icon('download', 22)}</div>
    <div class="eyebrow">INSTALL THE APP</div>
    <h2 class="modal__title" id="install-title">Put BeforeTube on your home screen</h2>
    <p class="modal__lead">Install BeforeTube as an app: it gets its own icon, opens full-screen without browser tabs, and keeps its interface ready even when you’re offline. Video playback still needs an internet connection because YouTube streams the video.</p>
    ${insecure}
    ${installStepsHtml(platform)}
    <div class="help-note">${icon('info', 16)}<span><strong>Free and private:</strong> installing adds no accounts and no tracking. On Android, the self-contained app runs its own local server and keeps your library on the device.</span></div>
    <div class="modal__actions">
      <a class="btn btn--ghost" href="/about#install">Install guide</a>
      <button class="btn btn--primary" type="button" data-action="close-modal">Done</button>
    </div>
  </div>`;
}
