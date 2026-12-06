'use strict';

/*
 * Duplicate detection.
 *
 * Exact duplicate : the URL string is identical.
 * Near duplicate  : the URLs differ, but point at the same page once we ignore
 *                   things that don't change what you see:
 *                     - http vs https, a leading "www."
 *                     - trailing slashes
 *                     - #fragments (except app routes such as "#/inbox" or "#!/x")
 *                     - tracking parameters (utm_*, fbclid, gclid, ...)
 *                     - query parameter order
 *                     - Google Docs / Sheets / Slides / Forms / Drive files: every
 *                       tab, view mode or sheet of the same file counts as one file.
 */

const TRACKING_PARAM =
  /^(utm_[a-z0-9_]+|fbclid|gclid|gclsrc|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|ref_src|ref_url)$/i;

const GOOGLE_FILE =
  /^(?:\/a\/[^/]+)?\/(document|spreadsheets|presentation|forms|drawings|file)(?:\/u\/\d+)?\/d\/(?:e\/)?([^/?#]+)/;

function normalizeUrl(raw) {
  raw = (raw || '').trim();
  let u;
  try {
    u = new URL(raw);
  } catch (_) {
    return 'raw:' + raw;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'raw:' + raw;

  const host = u.hostname.toLowerCase().replace(/^www\./, '');

  if (host === 'docs.google.com' || host === 'drive.google.com') {
    const m = u.pathname.match(GOOGLE_FILE);
    if (m) return `google:${m[1]}:${m[2]}`;
  }

  const port = u.port ? ':' + u.port : '';
  const path = u.pathname.replace(/\/+$/, '');
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAM.test(k))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const query = params.map(([k, v]) => `${k}=${v}`).join('&');
  const hash = /^#[!/]/.test(u.hash) ? u.hash : '';

  return `${host}${port}${path}${query ? '?' + query : ''}${hash}`;
}

// Short, human-readable reasons why the URLs in a near-duplicate set differ.
function diffReasons(urls) {
  const reasons = new Set();
  const parsed = urls.map((u) => {
    try { return new URL(u); } catch (_) { return null; }
  });
  const base = parsed[0];
  if (!base) return [];
  const bare = (h) => h.replace(/^www\./, '');
  const trim = (p) => p.replace(/\/+$/, '');

  for (const p of parsed.slice(1)) {
    if (!p) continue;
    if (p.protocol !== base.protocol) reasons.add('http vs https');
    if (bare(p.hostname) === bare(base.hostname) && p.hostname !== base.hostname) reasons.add('www');
    if (trim(p.pathname) !== trim(base.pathname)) reasons.add('document view or tab');
    else if (p.pathname !== base.pathname) reasons.add('trailing slash');
    if (p.search !== base.search) reasons.add('query parameters');
    if (p.hash !== base.hash) reasons.add('#fragment');
  }
  return [...reasons];
}

// Split every URL into [sharedStart, differingEnd] so the UI can highlight
// the part where the copies differ.
function splitCommon(urls) {
  if (urls.every((u) => u === urls[0])) return urls.map((u) => [u, '']);
  let prefix = urls[0];
  for (const u of urls.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < u.length && prefix[i] === u[i]) i++;
    prefix = prefix.slice(0, i);
  }
  // If the URLs already diverge at a natural boundary (end of URL, or the next
  // character starts a new path/query/fragment part), cut right there.
  // Otherwise back up to the start of the part that differs, so we highlight
  // "tab=t.0" rather than just "0".
  const boundary = urls.every((u) => u.length === prefix.length || '/?#&'.includes(u[prefix.length]));
  let cut = prefix.length;
  if (!boundary) {
    const lastDelim = Math.max(
      prefix.lastIndexOf('/'), prefix.lastIndexOf('?'),
      prefix.lastIndexOf('#'), prefix.lastIndexOf('&')
    );
    if (lastDelim >= 0) cut = lastDelim + 1;
  }
  return urls.map((u) => [u.slice(0, cut), u.slice(cut)]);
}

// nodes: bookmark nodes ({id, title, url, dateAdded}). Folders (no url) are ignored.
// Returns sets of 2+ bookmarks that point at the same page, oldest first.
function groupDuplicates(nodes) {
  const map = new Map();
  for (const n of nodes) {
    if (!n.url) continue;
    const key = normalizeUrl(n.url);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(n);
  }
  const groups = [];
  for (const [key, items] of map) {
    if (items.length < 2) continue;
    items.sort((a, b) => (a.dateAdded || 0) - (b.dateAdded || 0));
    const urls = items.map((i) => i.url.trim());
    const exact = urls.every((u) => u === urls[0]);
    groups.push({
      key,
      type: exact ? 'exact' : 'near',
      items,
      reasons: exact ? [] : diffReasons(urls),
      parts: splitCommon(urls),
    });
  }
  groups.sort(
    (a, b) =>
      b.items.length - a.items.length ||
      (a.items[0].title || '').localeCompare(b.items[0].title || '')
  );
  return groups;
}

if (typeof module !== 'undefined') {
  module.exports = { normalizeUrl, diffReasons, splitCommon, groupDuplicates };
}
