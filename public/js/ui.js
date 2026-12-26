// Reusable HTML fragments: cards, result rows, related items, channel cards,
// and skeletons.

import { icon } from './icons.js';
import {
  esc,
  fmtViews,
  fmtDate,
  fmtDuration,
  avatarHtml,
  channelHref,
  thumbImg,
  watchHref,
} from './utils.js';

export function channelAvatarHtml(channel, size = 72) {
  const title = channel?.title || channel?.author || channel?.name || '?';
  const url = channel?.avatarUrl || '';
  return `<span class="channel-avatar" style="--ch-size:${Number(size) || 72}px">
    ${avatarHtml(title, size)}
    ${url ? `<img class="channel-avatar__img" src="${esc(url)}" alt="" data-avatar-img loading="lazy" decoding="async">` : ''}
  </span>`;
}

export function authorLinkHtml(video, className = '') {
  const href = channelHref(video.channelId);
  const cls = className ? ` ${className}` : '';
  if (!href) return `<span class="channel-plain${cls}">${esc(video.author)}</span>`;
  return `<a class="channel-link${cls}" href="${href}" title="Open ${esc(video.author)} channel">${esc(video.author)}</a>`;
}

export function subscribeButtonHtml(channel, subscribed = false, { small = false } = {}) {
  if (!channelHref(channel.channelId || channel.id)) return '';
  const id = channel.channelId || channel.id;
  const title = channel.title || channel.author || 'Channel';
  return `<button class="btn ${small ? 'btn--small ' : ''}${subscribed ? 'btn--ghost' : 'btn--primary'} subscribe-btn${subscribed ? ' is-subscribed' : ''}" type="button" data-action="toggle-subscribe" data-channel-id="${esc(id)}" data-title="${esc(title)}" data-avatar-url="${esc(channel.avatarUrl || '')}" aria-pressed="${subscribed}">
    ${icon(subscribed ? 'check' : 'bell', small ? 14 : 15)}<span>${subscribed ? 'Following' : 'Follow'}</span>
  </button>`;
}

export function thumbSaveButton(id, saved) {
  const label = saved ? 'Remove from Watch later' : 'Save to Watch later';
  return `<button class="thumb-save${saved ? ' is-saved' : ''}" type="button" data-action="toggle-save" data-id="${esc(id)}" aria-label="${label}" aria-pressed="${saved}" title="${label}">${icon('bookmark', 17)}</button>`;
}

export function videoCardHtml(video, { saved = false, progress = 0 } = {}) {
  const href = watchHref(video.id);
  const dur = fmtDuration(video.lengthSeconds);
  const chHref = channelHref(video.channelId);
  const pct = Number(progress);
  const progressBar =
    Number.isFinite(pct) && pct > 0
      ? `<span class="watch-progress" aria-hidden="true"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></span>`
      : '';
  const avatar = avatarHtml(video.author, 36);
  return `
  <article class="video-card" data-card-link>
    <div class="video-card__thumb thumb">
      <a class="thumb-link" href="${href}" aria-label="Play ${esc(video.title)}">
        ${thumbImg(video)}
        ${dur ? `<span class="duration">${dur}</span>` : ''}
        ${progressBar}
      </a>
      ${thumbSaveButton(video.id, saved)}
    </div>
    <div class="video-card__body">
      ${chHref ? `<a class="avatar-link" href="${chHref}" aria-label="Open ${esc(video.author)} channel">${avatar}</a>` : avatar}
      <div class="video-card__text">
        <a class="video-card__title" href="${href}" title="${esc(video.title)}">${esc(video.title)}</a>
        <div class="video-card__meta">
          ${authorLinkHtml(video, 'video-card__channel')}
          <span class="meta-dot">•</span><span>${fmtViews(video.views)}</span>
          <span class="meta-dot">•</span><span class="video-card__date">${esc(fmtDate(video.date))}</span>
        </div>
      </div>
    </div>
  </article>`;
}

export function resultRowHtml(video, { saved = false } = {}) {
  const href = watchHref(video.id);
  const dur = fmtDuration(video.lengthSeconds);
  const chHref = channelHref(video.channelId);
  const avatar = avatarHtml(video.author, 26);
  return `
  <article class="result-row" data-card-link>
    <div class="result-row__thumb thumb">
      <a class="thumb-link" href="${href}" aria-label="Play ${esc(video.title)}">
        ${thumbImg(video)}
        ${dur ? `<span class="duration">${dur}</span>` : ''}
      </a>
      ${thumbSaveButton(video.id, saved)}
    </div>
    <div class="result-row__body">
      <a class="result-row__title" href="${href}">${esc(video.title)}</a>
      <div class="result-row__meta">
        <span>${fmtViews(video.views)}</span>
        <span class="meta-dot">•</span>
        <span class="date-ok">${icon('check', 13)} Before cutoff · ${esc(fmtDate(video.date))}</span>
      </div>
      ${video.snippet ? `<p class="result-row__snippet">${esc(video.snippet)}</p>` : ''}
      <div class="result-row__channel">
        ${chHref ? `<a class="avatar-link" href="${chHref}" aria-label="Open ${esc(video.author)} channel">${avatar}</a>` : avatar}
        ${authorLinkHtml(video, 'result-row__channel-link')}
      </div>
    </div>
  </article>`;
}

export function relatedCardHtml(video) {
  const href = watchHref(video.id);
  const dur = fmtDuration(video.lengthSeconds);
  return `
  <article class="related-card" data-card-link>
    <div class="related-card__thumb thumb">
      <a class="thumb-link" href="${href}" aria-label="Play ${esc(video.title)}">
        ${thumbImg(video)}
        ${dur ? `<span class="duration">${dur}</span>` : ''}
      </a>
    </div>
    <div class="related-card__body">
      <a class="related-card__title" href="${href}" title="${esc(video.title)}">${esc(video.title)}</a>
      <div class="related-card__meta">${authorLinkHtml(video, 'related-card__channel')}</div>
      <div class="related-card__meta">${fmtViews(video.views)} · ${esc(fmtDate(video.date))}</div>
    </div>
  </article>`;
}

export function channelCardHtml(channel, { subscribed = false, showFollow = true } = {}) {
  const id = channel.channelId || channel.id;
  const href = channelHref(id);
  const title = channel.title || 'Channel';
  const metaParts = [channel.handle, channel.subscribersText, channel.videoCountText].filter(Boolean);
  const description = channel.description || '';
  const avatar = channelAvatarHtml({ title, avatarUrl: channel.avatarUrl || '' }, 84);
  return `
  <article class="channel-card">
    <a class="channel-card__main" href="${href}" aria-label="Open ${esc(title)} channel">
      ${avatar}
      <span class="channel-card__body">
        <span class="channel-card__title">${esc(title)}</span>
        ${metaParts.length ? `<span class="channel-card__meta">${metaParts.map((part) => esc(part)).join(' · ')}</span>` : ''}
        ${description ? `<span class="channel-card__desc">${esc(description)}</span>` : ''}
      </span>
    </a>
    <div class="channel-card__actions">
      ${showFollow ? subscribeButtonHtml({ channelId: id, title, avatarUrl: channel.avatarUrl || '' }, subscribed, { small: true }) : ''}
      <a class="btn btn--small btn--ghost" href="${href}">View channel ${icon('arrowRight', 14)}</a>
    </div>
  </article>`;
}

export function gridSkeletonHtml(count = 8) {
  return Array.from(
    { length: count },
    () => `
    <div class="video-card skeleton-card" aria-hidden="true">
      <div class="video-card__thumb skeleton skeleton--thumb"></div>
      <div class="video-card__body">
        <div class="skeleton skeleton--avatar"></div>
        <div class="video-card__text">
          <div class="skeleton skeleton--line"></div>
          <div class="skeleton skeleton--line skeleton--short"></div>
          <div class="skeleton skeleton--line skeleton--tiny"></div>
        </div>
      </div>
    </div>`,
  ).join('');
}

export function resultsSkeletonHtml(count = 6) {
  return Array.from(
    { length: count },
    () => `
    <div class="result-row skeleton-row" aria-hidden="true">
      <div class="result-row__thumb skeleton skeleton--thumb"></div>
      <div class="result-row__body">
        <div class="skeleton skeleton--line skeleton--title-wide"></div>
        <div class="skeleton skeleton--line skeleton--short"></div>
        <div class="skeleton skeleton--line"></div>
        <div class="skeleton skeleton--line skeleton--medium"></div>
      </div>
    </div>`,
  ).join('');
}

export function channelSkeletonHtml(count = 4) {
  return Array.from(
    { length: count },
    () => `
    <div class="channel-card channel-card--skeleton" aria-hidden="true">
      <div class="channel-card__main">
        <div class="skeleton channel-skeleton-avatar"></div>
        <div class="channel-card__body">
          <div class="skeleton skeleton--line skeleton--medium"></div>
          <div class="skeleton skeleton--line skeleton--short"></div>
          <div class="skeleton skeleton--line"></div>
        </div>
      </div>
    </div>`,
  ).join('');
}

export function relatedSkeletonHtml(count = 6) {
  return Array.from(
    { length: count },
    () => `
    <div class="related-card skeleton-related" aria-hidden="true">
      <div class="related-card__thumb skeleton skeleton--thumb"></div>
      <div class="related-card__body">
        <div class="skeleton skeleton--line"></div>
        <div class="skeleton skeleton--line skeleton--medium"></div>
        <div class="skeleton skeleton--line skeleton--short"></div>
      </div>
    </div>`,
  ).join('');
}

export function watchSkeletonHtml() {
  return `
  <div class="watch-layout" aria-hidden="true">
    <div class="watch-main">
      <div class="skeleton skeleton--player"></div>
      <div class="skeleton skeleton--line skeleton--watch-title"></div>
      <div class="skeleton skeleton--line skeleton--short"></div>
      <div class="watch-skeleton-chips">
        <div class="skeleton skeleton--chip"></div>
        <div class="skeleton skeleton--chip"></div>
        <div class="skeleton skeleton--chip"></div>
      </div>
      <div class="skeleton skeleton--channel"></div>
      <div class="skeleton skeleton--desc"></div>
    </div>
    <aside class="watch-side">
      <div class="skeleton skeleton--line skeleton--short"></div>
      ${relatedSkeletonHtml(6)}
    </aside>
  </div>`;
}
