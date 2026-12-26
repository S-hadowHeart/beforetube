// Channel page: date-verified archive walked oldest -> newest. The server
// stops the walk at the first verified upload published on or after the
// cutoff; this module just renders and paginates what it returns.

import { icon } from './icons.js';
import { esc, fetchJson, errorMessageOf } from './utils.js';
import {
  videoCardHtml,
  channelAvatarHtml,
  subscribeButtonHtml,
  gridSkeletonHtml,
} from './ui.js';
import { statePanelHtml } from './templates.js';

const CHANNEL_RE = /^UC[A-Za-z0-9_-]{22}$/;

function pageWrap(inner, extraClass = '') {
  return `<div class="page channel-page${extraClass ? ` ${extraClass}` : ''}">${inner}</div>`;
}

function skeletonHtml() {
  return pageWrap(
    `
    <div class="skeleton skeleton--channel-banner"></div>
    <div class="channel-head__main">
      <div class="skeleton channel-skeleton-avatar channel-skeleton-avatar--lg"></div>
      <div class="channel-head__text">
        <div class="skeleton skeleton--line skeleton--medium"></div>
        <div class="skeleton skeleton--line skeleton--short"></div>
      </div>
    </div>
    <div class="skeleton skeleton--desc channel-skeleton-about"></div>
    <div class="channel-archive">
      <div class="skeleton skeleton--line skeleton--short"></div>
      <div class="video-grid channel-skeleton-grid">${gridSkeletonHtml(8)}</div>
    </div>`,
    'channel-page--loading',
  );
}

function archiveNote(S) {
  if (S.oldestApplied === false) {
    return 'This channel does not expose oldest-first sorting on YouTube, so this is a date-verified sample of its uploads.';
  }
  return 'Walking from this channel’s oldest upload toward today. Every upload is date-checked, and the walk stops at the first one published on or after Nov 30, 2022.';
}

function footerHtml(S) {
  if (S.loadingMore) {
    return `<div class="load-more-wrap"><button class="btn btn--outline" type="button" disabled><span class="spinner" aria-hidden="true"></span> Checking the next uploads…</button></div>`;
  }
  if (S.moreError) {
    return `<div class="inline-error">
      ${icon('alert', 18)}
      <p>${esc(S.moreError)}</p>
      ${
        S.expired
          ? `<button class="btn btn--small btn--primary" type="button" data-action="retry-route">Reload channel</button>`
          : `<button class="btn btn--small btn--light" type="button" data-action="load-more-channel">${icon('refresh', 15)} Try again</button>`
      }
    </div>`;
  }
  if (S.stopped) {
    const why =
      S.stopReason === 'live'
        ? 'The walk reached a live broadcast, which cannot be part of a verified archive.'
        : 'The walk stopped at the first verified upload published on or after Nov 30, 2022.';
    return `<div class="end-note end-note--stop">${icon('lock', 15)} ${why} Nothing newer from this channel is shown.</div>`;
  }
  if (S.nextCursor) {
    return `<div class="load-more-wrap"><button class="btn btn--outline" type="button" data-action="load-more-channel">Show more videos ${icon('chevronDown', 16)}</button></div>`;
  }
  if (S.videos.length) {
    return S.oldestApplied === false
      ? `<div class="end-note">${icon('check', 15)} That’s every verified upload in this sample</div>`
      : `<div class="end-note">${icon('check', 15)} Reached the newest pre-cutoff upload on this channel</div>`;
  }
  return '';
}

function emptyHtml(S) {
  let title = 'No verified pre-cutoff uploads';
  let text =
    'Nothing on this channel could be verified as published before Nov 30, 2022. Private, deleted, or undated uploads stay hidden.';
  if (S.stopped) {
    title = 'Nothing here before the cutoff';
    text =
      S.stopReason === 'live'
        ? 'The oldest upload in this channel’s archive walk is a live broadcast, so there are no verified pre-cutoff videos to show.'
        : 'The archive walk stopped at this channel’s first verified upload, and it was published on or after Nov 30, 2022. Nothing from it belongs in the archive.';
  } else if (S.exhausted) {
    title = 'This channel has no eligible uploads';
    text = S.oldestApplied === false
      ? 'YouTube didn’t return any uploads from this channel that could be verified before Nov 30, 2022.'
      : 'This channel’s public uploads could not be verified as published before Nov 30, 2022.';
  }
  return statePanelHtml({
    iconName: 'archive',
    eyebrow: 'EMPTY VERIFIED ARCHIVE',
    title,
    text,
    actions: `<button class="btn btn--primary" type="button" data-action="surprise">${icon('shuffle', 17)} Surprise me</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Home</a>`,
    footnote: `${icon('lock', 14)} Nothing published on or after Nov 30, 2022 is ever listed.`,
  });
}

function cardListHtml(S, ctx) {
  return S.videos.map((v) => videoCardHtml(v, { saved: ctx.isSaved(v.id) })).join('');
}

function archiveSectionHtml(S, ctx) {
  const count = S.videos.length;
  return `
  <section class="channel-archive" aria-label="Channel video archive">
    <div class="section-head">
      <div>
        <div class="eyebrow">${icon('archive', 14)} VERIFIED CHANNEL ARCHIVE</div>
        <h2 class="section-title">Videos before the cutoff</h2>
        <p class="section-sub">${esc(archiveNote(S))}</p>
      </div>
      <span class="count-pill" id="channel-count">${count} video${count === 1 ? '' : 's'} shown</span>
    </div>
    ${
      count
        ? `<div class="video-grid" id="channel-grid">${cardListHtml(S, ctx)}</div>`
        : `<div id="channel-grid" hidden></div>${emptyHtml(S)}`
    }
    <div id="channel-more">${footerHtml(S)}</div>
  </section>`;
}

function headerHtml(profile, S, ctx) {
  const id = S.id || profile.id;
  const subscribed = ctx.isSubscribed(id);
  const meta = [profile.handle, profile.subscribersText, profile.videoCountText].filter(Boolean);
  const description = profile.description || '';
  const aboutOpen = description.length > 0 && description.length <= 320;
  return `
  <header class="channel-head">
    <div class="channel-banner${profile.bannerUrl ? ' has-img' : ''}" aria-hidden="true">
      ${profile.bannerUrl ? `<img class="channel-banner__img" src="${esc(profile.bannerUrl)}" alt="" decoding="async" data-banner-img>` : ''}
    </div>
    <div class="channel-head__main">
      <div class="channel-head__avatar">${channelAvatarHtml({ title: profile.title, avatarUrl: profile.avatarUrl }, 96)}</div>
      <div class="channel-head__text">
        <h1 class="channel-title">${esc(profile.title)}</h1>
        <div class="channel-meta">
          ${meta.map((part) => `<span>${esc(part)}</span>`).join('<span class="meta-dot">•</span>')}
        </div>
      </div>
      <div class="channel-head__actions">
        ${subscribeButtonHtml({ channelId: id, title: profile.title, avatarUrl: profile.avatarUrl }, subscribed)}
        <a class="btn btn--ghost btn--small" href="${esc(profile.url || `https://www.youtube.com/channel/${id}`)}" target="_blank" rel="noopener noreferrer">${icon('external', 15)} YouTube</a>
      </div>
    </div>
    <details class="channel-about"${aboutOpen ? ' open' : ''}>
      <summary>${icon('info', 15)} About this channel</summary>
      <div class="channel-about__body">
        <p class="channel-about__desc">${esc(description || 'This channel has no description.')}</p>
        <dl class="channel-about__facts">
          <div><dt>Channel ID</dt><dd><code>${esc(id)}</code></dd></div>
          ${profile.handle ? `<div><dt>Handle</dt><dd>${esc(profile.handle)}</dd></div>` : ''}
          ${profile.subscribersText ? `<div><dt>Audience</dt><dd>${esc(profile.subscribersText)}</dd></div>` : ''}
          ${profile.videoCountText ? `<div><dt>Uploads on YouTube</dt><dd>${esc(profile.videoCountText)}</dd></div>` : ''}
        </dl>
      </div>
    </details>
  </header>`;
}

function errorHtml(error, { notFound = false } = {}) {
  if (notFound) {
    return pageWrap(
      statePanelHtml({
        iconName: 'compass',
        eyebrow: 'CHANNEL NOT FOUND',
        title: 'That channel could not be found.',
        text: 'YouTube did not return a channel for that link. It may be mistyped, or the channel may no longer exist.',
        actions: `<button class="btn btn--primary" type="button" data-action="focus-search">${icon('search', 17)} Search channels</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Back to home</a>`,
      }),
    );
  }
  return pageWrap(
    statePanelHtml({
      iconName: 'alert',
      tone: 'danger',
      eyebrow: 'CHANNEL UNAVAILABLE',
      title: 'This channel’s archive could not be loaded.',
      text: esc(error || 'The server could not check this channel right now. Please try again.'),
      actions: `<button class="btn btn--primary" type="button" data-action="retry-route">${icon('refresh', 17)} Try again</button><a class="btn btn--ghost" href="#/">${icon('home', 17)} Home</a>`,
    }),
  );
}

export function createChannelPage(ctx) {
  const { main } = ctx;
  let generation = 0;
  let page = null;

  function cleanup() {
    generation += 1;
    page = null;
  }

  function viewHtml(S) {
    return pageWrap(`${headerHtml(S.profile, S, ctx)}${archiveSectionHtml(S, ctx)}`);
  }

  function updateFooter(S) {
    const more = document.getElementById('channel-more');
    if (more) more.innerHTML = footerHtml(S);
  }

  function updateArchive(S) {
    const grid = document.getElementById('channel-grid');
    if (grid) {
      grid.hidden = S.videos.length === 0;
      grid.innerHTML = cardListHtml(S, ctx);
    }
    const count = document.getElementById('channel-count');
    if (count) count.textContent = `${S.videos.length} video${S.videos.length === 1 ? '' : 's'} shown`;
    updateFooter(S);
  }

  async function mount(epoch, channelId) {
    cleanup();
    const S = {
      gen: generation,
      id: channelId,
      profile: null,
      videos: [],
      nextCursor: null,
      stopped: false,
      stopReason: null,
      exhausted: false,
      oldestApplied: true,
      loading: true,
      loadingMore: false,
      error: null,
      moreError: null,
      expired: false,
      stats: null,
    };
    page = S;
    document.title = 'Channel — BeforeTube';

    if (typeof channelId !== 'string' || !CHANNEL_RE.test(channelId)) {
      main.innerHTML = errorHtml('', { notFound: true });
      return;
    }

    main.innerHTML = skeletonHtml();
    const res = await fetchJson(`/api/channel/${encodeURIComponent(channelId)}`);
    if (S.gen !== generation) return;

    if (!res.ok) {
      const code = res.data?.error?.code;
      document.title = 'Channel unavailable — BeforeTube';
      main.innerHTML = errorHtml(errorMessageOf(res, ''), {
        notFound: res.status === 404 || code === 'CHANNEL_NOT_FOUND' || code === 'INVALID_CHANNEL_ID',
      });
      return;
    }

    const d = res.data || {};
    if (!d.channel || typeof d.channel !== 'object' || !Array.isArray(d.videos)) {
      main.innerHTML = errorHtml('The server returned an unexpected channel payload.');
      return;
    }

    S.profile = d.channel;
    S.videos = d.videos;
    S.nextCursor = d.nextCursor || null;
    S.stopped = Boolean(d.stopped);
    S.stopReason = d.stopReason || null;
    S.exhausted = Boolean(d.exhausted);
    S.oldestApplied = d.oldestApplied !== false;
    S.stats = d.stats || null;
    S.loading = false;
    document.title = `${S.profile.title || 'Channel'} — BeforeTube`;
    main.innerHTML = viewHtml(S);
  }

  async function loadMore() {
    const S = page;
    if (!S || S.loading || S.loadingMore || !S.nextCursor) return;
    S.loadingMore = true;
    S.moreError = null;
    S.expired = false;
    updateFooter(S);

    const res = await fetchJson(`/api/channel?cursor=${encodeURIComponent(S.nextCursor)}`);
    if (S !== page) return;
    S.loadingMore = false;

    if (!res.ok) {
      const code = res.data?.error?.code;
      if (res.status === 410 || code === 'CHANNEL_EXPIRED') {
        S.expired = true;
        S.nextCursor = null;
        S.moreError = res.data?.error?.message || 'This channel archive session expired. Reload the channel to continue.';
      } else {
        S.moreError = errorMessageOf(res, 'Could not load more of this channel right now. Please try again.');
      }
      updateFooter(S);
      return;
    }

    const d = res.data || {};
    const seen = new Set(S.videos.map((v) => v.id));
    for (const video of Array.isArray(d.videos) ? d.videos : []) {
      if (video?.id && !seen.has(video.id)) {
        seen.add(video.id);
        S.videos.push(video);
      }
    }
    S.nextCursor = d.nextCursor || null;
    S.stopped = Boolean(d.stopped);
    S.stopReason = d.stopReason || null;
    S.exhausted = Boolean(d.exhausted);
    if (d.stats) S.stats = d.stats;
    updateArchive(S);
  }

  return {
    mount,
    cleanup,
    loadMore,
    getPage: () => page,
  };
}
