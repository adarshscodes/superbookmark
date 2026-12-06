'use strict';

/* Shared by the manager page and the "Send to Super Bookmarks" window. */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return el;
}

const ICONS = {
  chevron: '<path d="M9 6l6 6-6 6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sort: '<path d="M4 7h9M4 12h6M4 17h3"/><path d="M17 5v14m0 0l-3-3m3 3l3-3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  move: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13h6m0 0l-2.5-2.5M15 13l-2.5 2.5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
};

function ico(name, extra, size = 16) {
  const s = document.createElement('span');
  s.className = 'ico' + (extra ? ' ' + extra : '');
  s.innerHTML =
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" ` +
    `stroke-width="${size < 12 ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return s;
}


const plural = (n, w) => `${n} ${n === 1 ? w : w + (/(ch|sh|s|x)$/.test(w) ? 'es' : 's')}`;

/* Tag colors (from the supplied palette). Each tag owns one color, so at most 12 tags. */
const PALETTE = [
  { name: 'Vivid Yellow', hex: '#FFB300' },
  { name: 'Strong Purple', hex: '#803E75' },
  { name: 'Vivid Orange', hex: '#FF6800' },
  { name: 'Very Light Blue', hex: '#A6BDD7' },
  { name: 'Vivid Red', hex: '#C10020' },
  { name: 'Grayish Yellow', hex: '#CEA262' },
  { name: 'Medium Gray', hex: '#817066' },
  { name: 'Vivid Green', hex: '#007D34' },
  { name: 'Strong Purplish Pink', hex: '#F6768E' },
  { name: 'Strong Blue', hex: '#00538A' },
  { name: 'Strong Yellowish Pink', hex: '#FF7A5C' },
  { name: 'Deep Purple', hex: '#53377A' },
];
function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
// Text color for a solid tag-colored pill: whichever of white / ink contrasts more.
function onColor(hex) {
  const L = lum(hex);
  return 1.05 / (L + 0.05) >= (L + 0.05) / (lum('#161C26') + 0.05) ? '#FFFFFF' : '#161C26';
}
const tagStyle = (t) => `--c:${t.color};--on:${onColor(t.color)}`;


/* ---------- dates, URLs, discover periods ---------- */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// DD mmm YY, e.g. 05 Dec 26
function fmtShortDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`;
}

// In lists, URLs drop the leading "https://" and are cut to their first 32 characters
// (the full URL stays in the tooltip).
const URL_MAX = 32;
function shortUrl(u) {
  const bare = u.replace(/^https:\/\//i, '');
  return bare.length > URL_MAX ? bare.slice(0, URL_MAX) + '…' : bare;
}

const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
];

// [start, end) in ms. Today = since local midnight; Yesterday = the previous calendar day;
// This week = since Monday; This month = since the 1st of the current month.
function periodRange(key, now = new Date()) {
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const back = (n) => { const d = new Date(sod); d.setDate(d.getDate() - n); return d.getTime(); };
  switch (key) {
    case 'today': return [sod.getTime(), Infinity];
    case 'yesterday': return [back(1), sod.getTime()];
    case 'week': return [back((sod.getDay() + 6) % 7), Infinity];
    case 'month': return [new Date(now.getFullYear(), now.getMonth(), 1).getTime(), Infinity];
    default: return [0, Infinity];
  }
}

/* ---------- Google Calendar event (no sign-in needed: a prefilled "create event" link) ---------- */

// The next Saturday at 10:00 local time that is still in the future.
// Saturday before 10:00 gives today; Saturday at or after 10:00 gives the following week.
function nextSaturday10(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0, 0);
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 7);
  return d;
}

// YYYYMMDDTHHMMSS in local time (paired with a ctz= time zone in the link)
const fmtCalDate = (d) =>
  `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}` +
  `T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;

const CAL_MAX_URL = 7500;   // keep the link comfortably below what Google's servers accept

// items: [{title, url}]. Returns { url, included, total, start, end }.
// The event lasts 30 minutes. The description lists every link, one per line, so Calendar shows
// them as clickable links. If they would not fit in one link, titles go first, then trailing links.
function calendarUrl(items, opts = {}) {
  const now = opts.now || new Date();
  const start = nextSaturday10(now);
  const end = new Date(start.getTime() + 30 * 60000);
  let tz = opts.tz;
  if (tz === undefined) { try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (_) { tz = ''; } }
  const n = items.length;
  const noun = n === 1 ? 'bookmark' : 'bookmarks';
  const title = opts.folder ? `${opts.folder}: ${n} ${noun} to open` : `${n} ${noun} to open`;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const build = (details) =>
    'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    '&text=' + encodeURIComponent(title) +
    '&dates=' + fmtCalDate(start) + '/' + fmtCalDate(end) +
    (tz ? '&ctz=' + encodeURIComponent(tz) : '') +
    '&details=' + encodeURIComponent(details);

  const head = `Links sent from SuperBookmarks (${n}):`;
  const out = (url, included) => ({ url, included, total: n, start, end });

  const full = build([head, ...items.map((it, i) => `${i + 1}. ${clean(it.title) || it.url}\n${it.url}`)].join('\n\n'));
  if (full.length <= CAL_MAX_URL) return out(full, n);

  const plain = build([head, ...items.map((it) => it.url)].join('\n'));
  if (plain.length <= CAL_MAX_URL) return out(plain, n);

  const partial = (k) => build([
    head,
    ...items.slice(0, k).map((it) => it.url),
    `…and ${n - k} more not included (too many for one event).`,
  ].join('\n'));
  let lo = 0, hi = n - 1;               // largest k that fits
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (partial(mid).length <= CAL_MAX_URL) lo = mid; else hi = mid - 1;
  }
  return out(partial(lo), lo);
}

if (typeof module !== 'undefined') module.exports = { fmtShortDate, shortUrl, periodRange, PERIODS, plural, nextSaturday10, calendarUrl, CAL_MAX_URL };
