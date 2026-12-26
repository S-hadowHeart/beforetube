// Formatting, escaping, API, and thumbnail helpers shared by the app.

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

export { esc as escapeHtml };

const VIEW_FMT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const DATE_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

export function fmtViews(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return 'No views';
  return `${VIEW_FMT.format(num)} views`;
}

export function fmtViewsShort(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return 'No views';
  return VIEW_FMT.format(num);
}

export function fmtDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return '';
  return DATE_FMT.format(d);
}

export function fmtDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function fmtClock(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function fmtNumber(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('en-US');
}

function hashString(text) {
  let h = 2166136261;
  const str = String(text || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function avatarHtml(name, size = 36) {
  const clean = String(name || '?').trim();
  const initial = (Array.from(clean)[0] || '?').toUpperCase();
  const hue = hashString(clean) % 360;
  const px = Number(size) || 36;
  return `<span class="avatar" style="--av-size:${px}px;--av-bg:hsl(${hue} 46% 30%);--av-fg:hsl(${hue} 85% 86%)" aria-hidden="true">${esc(initial)}</span>`;
}

export function thumbUrl(id, quality = 'hq') {
  return `https://i.ytimg.com/vi/${encodeURIComponent(id)}/${quality}default.jpg`;
}

export function thumbImg(video) {
  return `<img class="thumb-img" src="${thumbUrl(video.id, 'hq')}" data-thumb-id="${esc(video.id)}" loading="lazy" decoding="async" alt="">`;
}

/** Image error fallback: hqdefault -> mqdefault -> styled placeholder. */
export function installThumbFallback() {
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (!img.dataset.thumbId) return;
      if (img.dataset.thumbStep === '1') {
        img.dataset.thumbStep = '2';
        img.classList.add('thumb-img--broken');
        img.removeAttribute('src');
        return;
      }
      if (!img.dataset.thumbStep) {
        img.dataset.thumbStep = '1';
        img.src = thumbUrl(img.dataset.thumbId, 'mq');
      }
    },
    true,
  );
}

export function watchHref(id) {
  return `#/watch?v=${encodeURIComponent(id)}`;
}

export function isValidVideoId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
}

export function isValidChannelId(id) {
  return typeof id === 'string' && /^UC[A-Za-z0-9_-]{22}$/.test(id);
}

export function channelHref(id) {
  return isValidChannelId(id) ? `#/channel/${encodeURIComponent(id)}` : '';
}

export function installAvatarFallback() {
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.avatarImg) {
        img.dataset.avatarFailed = '1';
        img.hidden = true;
      } else if (img.dataset.bannerImg) {
        img.hidden = true;
      }
    },
    true,
  );
}

export function resultsHref(q, sort = 'relevance') {
  const params = new URLSearchParams();
  params.set('q', q);
  if (sort && sort !== 'relevance') params.set('sort', sort);
  return `#/results?${params.toString()}`;
}

export function channelsHref(q) {
  const params = new URLSearchParams();
  params.set('q', q);
  params.set('type', 'channels');
  return `#/results?${params.toString()}`;
}

export function playlistHref(id) {
  return `#/playlist/${encodeURIComponent(String(id))}`;
}

export async function fetchJson(url, { timeout = 45000, method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const options = {
    method,
    headers: { Accept: 'application/json' },
    signal: controller.signal,
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  try {
    const res = await fetch(url, options);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: {
        error: {
          code: aborted ? 'TIMEOUT' : 'NETWORK',
          message: aborted
            ? 'That took too long. Please try again.'
            : 'Could not reach the archive server. Check your connection and try again.',
        },
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

export function errorMessageOf(result, fallback = 'Something went wrong. Please try again.') {
  return result?.data?.error?.message || fallback;
}
