// Watch page: validates the video with the server, renders metadata and
// related pre-cutoff videos, and hands playback to the persistent player.
// The player itself lives in player.js so it can survive navigation and
// shrink into the mini-player.

import { icon } from './icons.js';
import {
  esc,
  fmtViews,
  fmtDate,
  fetchJson,
  errorMessageOf,
  avatarHtml,
  channelHref,
  watchHref,
} from './utils.js';
import { relatedCardHtml, relatedSkeletonHtml, watchSkeletonHtml } from './ui.js';

function blockedHtml(error) {
  const code = error?.code || 'UNAVAILABLE';
  const video = error?.video || null;
  const videoLine =
    video && video.title
      ? `<div class="blocked-video">
           <span class="blocked-video__label">You tried to open</span>
           <strong>${esc(video.title)}</strong>
           <span>${esc(video.author || 'Unknown channel')}${video.date ? ` · Published ${esc(fmtDate(video.date))}` : ''}</span>
         </div>`
      : '';

  let iconName = 'lock';
  let eyebrow = 'BLOCKED BY THE CUTOFF';
  let title = 'This one lives after Nov 30, 2022.';
  let body =
    'BeforeTube only plays videos published before Nov 30, 2022. This video is outside the archive, so it was never loaded.';

  if (code === 'LIVE_NOW') {
    iconName = 'alert';
    eyebrow = 'LIVE BROADCAST';
    title = 'Live broadcasts are not part of the archive.';
    body =
      'A live stream changes in real time, so it cannot be verified as pre-cutoff content. Archived, finished uploads are welcome here — live signals are not.';
  } else if (code === 'UNAVAILABLE' || code === 'INVALID_VIDEO_ID') {
    iconName = 'hourglass';
    eyebrow = 'DATE NOT VERIFIED';
    title = code === 'INVALID_VIDEO_ID' ? 'That video link is not valid.' : 'We could not verify this video.';
    body =
      'It may be private, removed, region-blocked, or missing a publish date. When a date cannot be checked against Nov 30, 2022, the video stays hidden.';
  } else if (code === 'NETWORK' || code === 'TIMEOUT') {
    iconName = 'alert';
    eyebrow = 'CONNECTION PROBLEM';
    title = 'We could not check this video.';
    body = error?.message || 'The archive server could not be reached. Please try again.';
  }

  const retry =
    code === 'NETWORK' || code === 'TIMEOUT'
      ? `<button class="btn btn--primary" type="button" data-action="retry-route">${icon('refresh', 17)} Try again</button>`
      : `<a class="btn btn--primary" href="#/">Explore the archive</a>`;

  return `
  <section class="blocked-page">
    <div class="state-panel state-panel--wide state-panel--blocked">
      <div class="state-icon state-icon--danger">${icon(iconName, 28)}</div>
      <div class="eyebrow">${eyebrow}</div>
      <h1 class="state-title">${title}</h1>
      ${videoLine}
      <p class="state-text">${esc(body)}</p>
      <div class="state-actions">
        ${retry}
        <button class="btn btn--ghost" type="button" data-action="focus-search">${icon('search', 17)} Search for something older</button>
      </div>
      <p class="state-footnote">${icon('check', 14)} Every playable video is checked against the cutoff on the server.</p>
    </div>
  </section>`;
}

function channelLineHtml(video) {
  const href = channelHref(video.channelId);
  if (!href) return `<span class="channel-name">${esc(video.author)}</span>`;
  return `<a class="channel-name channel-name--link" href="${href}">${esc(video.author)}</a>`;
}

function followButtonHtml(video, subscribed) {
  if (!channelHref(video.channelId)) return '';
  return `<button class="btn btn--small ${subscribed ? 'btn--ghost' : 'btn--primary'} subscribe-btn${subscribed ? ' is-subscribed' : ''}" type="button" data-action="toggle-subscribe" data-channel-id="${esc(video.channelId)}" data-title="${esc(video.author)}" aria-pressed="${subscribed}">
    ${icon(subscribed ? 'check' : 'bell', 15)}<span>${subscribed ? 'Following' : 'Follow'}</span>
  </button>`;
}

function watchViewHtml(video, { subscribed = false } = {}) {
  const href = channelHref(video.channelId);
  return `
  <div class="watch-layout">
    <div class="watch-main">
      <div class="player-shell" id="player-slot">
        <div class="player-slot__placeholder">
          <div class="player-slot__closed">
            <span class="player-slot__icon">${icon('play', 24)}</span>
            <span>Player closed or not started.</span>
            <button class="btn btn--small btn--light" type="button" data-action="reopen-player" data-id="${esc(video.id)}">${icon('play', 15)} Play video</button>
          </div>
          <div class="player-slot__mini-note">
            ${icon('miniplayer', 18)}
            <span>Playing in the miniplayer</span>
            <button class="btn btn--small btn--light" type="button" data-action="expand-player">${icon('theater', 15)} Expand</button>
          </div>
        </div>
      </div>

      <h1 class="watch-title">${esc(video.title)}</h1>

      <div class="watch-meta-row">
        <div class="watch-meta">
          <span>${fmtViews(video.views)}</span>
          <span class="meta-dot">•</span>
          <span class="date-ok">${icon('check', 14)} Published ${esc(fmtDate(video.date))}</span>
          <span class="cutoff-tag">${icon('lock', 12)} Before cutoff</span>
        </div>
        <div class="watch-actions">
          <button class="action-btn like-btn" type="button" data-action="toggle-like" data-id="${esc(video.id)}" aria-pressed="false">
            ${icon('thumbsUp', 18)}<span class="action-btn__label">Like</span>
          </button>
          <button class="action-btn save-btn" type="button" data-action="open-save" data-id="${esc(video.id)}" aria-haspopup="dialog">
            ${icon('bookmark', 18)}<span class="action-btn__label">Save</span>
          </button>
          <button class="action-btn" type="button" data-action="share" data-id="${esc(video.id)}">
            ${icon('share', 18)}<span class="action-btn__label">Share</span>
          </button>
        </div>
      </div>

      <div class="channel-row">
        <div class="channel-info">
          ${
            href
              ? `<a class="avatar-link" href="${href}" aria-label="Open channel ${esc(video.author)}">${avatarHtml(video.author, 44)}</a>`
              : avatarHtml(video.author, 44)
          }
          <div class="channel-info__text">
            ${channelLineHtml(video)}
            <div class="channel-note">
              ${
                href
                  ? `<a href="${href}">${icon('archive', 12)} Pre-cutoff channel archive</a>`
                  : `${icon('lock', 12)} Channel page unavailable`
              }
            </div>
          </div>
        </div>
        <div class="channel-row__actions">
          ${followButtonHtml(video, subscribed)}
          <div class="verified-pill">${icon('check', 14)} Date verified by BeforeTube</div>
        </div>
      </div>

      <section class="description-card" aria-label="Video description">
        <div class="description-card__head">
          <strong>${fmtViews(video.views)}</strong><span class="meta-dot">•</span><span>${esc(fmtDate(video.date))}</span>
        </div>
        <p class="description-card__text is-clamped" id="desc-text">${esc(video.description || 'No description provided.')}</p>
        <button class="desc-toggle" id="desc-toggle" type="button" data-action="toggle-desc" hidden>Show more</button>
      </section>

      <div class="archive-note">
        ${icon('info', 17)}
        <p><strong>Archive mode:</strong> comments and YouTube’s own end-screen suggestions are hidden so nothing published after Nov 30, 2022 slips in. Channel pages are available, but their upload archive is walked oldest → newest and stops at the first post-cutoff upload. Descriptions are shown as they exist today.</p>
      </div>
    </div>

    <aside class="watch-side" aria-label="Up next">
      <div class="related-head">
        <h2>Up next before the cutoff</h2>
        <span class="related-sub">All dates verified</span>
      </div>
      <div id="related-list" class="related-list">${relatedSkeletonHtml(6)}</div>
    </aside>
  </div>`;
}

export function createWatchPage(ctx) {
  const { main, player } = ctx;
  let generation = 0;
  let page = null;
  let lastNext = null;
  let lastNextFor = null;

  function cleanup() {
    generation += 1;
    page = null;
  }

  function updateRelatedDom(S) {
    const container = document.getElementById('related-list');
    if (!container || S.gen !== generation) return;
    if (S.relatedLoading) {
      container.innerHTML = relatedSkeletonHtml(6);
      return;
    }
    if (S.relatedError) {
      container.innerHTML = `
        <div class="related-message">
          ${icon('alert', 20)}
          <p>${esc(S.relatedError)}</p>
          <button class="btn btn--small btn--ghost" type="button" data-action="retry-related">${icon('refresh', 15)} Try again</button>
        </div>`;
      return;
    }
    if (!S.related || !S.related.length) {
      container.innerHTML = `
        <div class="related-message">
          ${icon('archive', 20)}
          <p>No more pre-cutoff videos to suggest for this one.</p>
          <a class="btn btn--small btn--ghost" href="#/">Browse the archive</a>
        </div>`;
      return;
    }
    container.innerHTML = S.related.map((video) => relatedCardHtml(video)).join('');
  }

  async function loadRelated(S) {
    if (S.gen !== generation) return;
    S.relatedLoading = true;
    S.relatedError = null;
    lastNext = null;
    lastNextFor = null;
    player.refreshUpNext();
    updateRelatedDom(S);
    const result = await fetchJson(`/api/related?id=${encodeURIComponent(S.id)}`);
    if (S.gen !== generation) return;
    S.relatedLoading = false;
    if (result.ok) {
      S.related = Array.isArray(result.data?.videos) ? result.data.videos : [];
    } else if (result.status === 403 || result.status === 404) {
      S.related = [];
    } else {
      S.relatedError = errorMessageOf(result, 'Could not load related videos right now.');
      S.related = [];
    }
    if (S.related.length) {
      lastNext = S.related[0];
      lastNextFor = S.video?.id || null;
    }
    updateRelatedDom(S);
    player.refreshUpNext();
  }

  function setupDescription() {
    const text = document.getElementById('desc-text');
    const toggle = document.getElementById('desc-toggle');
    if (!text || !toggle) return;
    const overflowing = text.scrollHeight > text.clientHeight + 4;
    toggle.hidden = !overflowing;
    if (!overflowing) text.classList.remove('is-clamped');
  }

  async function mount(epoch, id) {
    cleanup();
    const S = {
      gen: generation,
      id,
      video: null,
      related: null,
      relatedLoading: true,
      relatedError: null,
    };
    page = S;
    lastNext = null;
    lastNextFor = null;
    document.title = 'Watch — BeforeTube';
    main.innerHTML = watchSkeletonHtml();
    // While the next video is being verified, keep whatever was already
    // playing alive in the corner instead of leaving a dead rectangle.
    if (player.isOpen()) player.enterMini();

    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
      main.innerHTML = blockedHtml({ code: 'INVALID_VIDEO_ID' });
      player.refreshUpNext();
      return;
    }

    const result = await fetchJson(`/api/video/${encodeURIComponent(id)}`);
    if (S.gen !== generation) return;

    if (result.ok && result.data?.video) {
      S.video = result.data.video;
      document.title = `${S.video.title} — BeforeTube`;
      ctx.addToHistory(S.video.id);
      const subscribed = Boolean(ctx.isSubscribed?.(S.video.channelId));
      main.innerHTML = watchViewHtml(S.video, { subscribed });
      setupDescription();
      ctx.onWatchRendered?.(S.video);
      player.openVideo(S.video, { slot: document.getElementById('player-slot') });
      void loadRelated(S);
    } else {
      document.title = 'Blocked by the cutoff — BeforeTube';
      main.innerHTML = blockedHtml(result.data?.error || { code: 'UNAVAILABLE' });
      if (player.isOpen()) player.enterMini();
      player.refreshUpNext();
    }
  }

  function reopen() {
    if (!page?.video) return;
    player.openVideo(page.video, { slot: document.getElementById('player-slot') });
  }

  return {
    mount,
    cleanup,
    reopen,
    getUpNext() {
      if (!lastNext || !lastNextFor) return null;
      const currentId = player.currentId();
      return currentId && lastNextFor === currentId ? lastNext : null;
    },
    retryRelated: () => {
      if (page) void loadRelated(page);
    },
    toggleDescription(button) {
      const text = document.getElementById('desc-text');
      if (!text) return;
      const clamped = text.classList.toggle('is-clamped');
      if (button) button.textContent = clamped ? 'Show more' : 'Show less';
    },
  };
}
