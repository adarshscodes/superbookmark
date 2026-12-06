'use strict';

/*
 * Tag backup: export and import.
 *
 * The file holds the tag list and, for every bookmark, its URL, title, folder path, date added and tags.
 * Importing never creates or deletes bookmarks. It matches each tagged bookmark in the file to a bookmark
 * that already exists in Chrome (by URL) and puts the tags back on it. Everything here is pure so it can be
 * tested without a browser.
 */

const BACKUP_APP = 'SuperBookmarks';
const BACKUP_VERSION = 1;
const MAX_TAG_NAME = 24;

const cleanTagName = (s) => String(s == null ? '' : s).trim().slice(0, MAX_TAG_NAME);
const lowerName = (s) => cleanTagName(s).toLowerCase();
const folderKey = (p) => (Array.isArray(p) ? p : []).join('\u0000');

// bookmarks: [{id, url, title, folderPath: [..titles], dateAdded}]; tags: [{id, name, color}];
// tagMap: {bookmarkId: [tagId]}
function buildBackup({ bookmarks, tags, tagMap, now = new Date() }) {
  const nameOf = new Map(tags.map((t) => [t.id, t.name]));
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    tags: tags.map((t) => ({ name: t.name, color: t.color })),
    bookmarks: bookmarks.map((b) => ({
      url: b.url,
      title: b.title,
      folderPath: b.folderPath,
      dateAdded: b.dateAdded,
      tags: (tagMap[b.id] || []).map((id) => nameOf.get(id)).filter(Boolean),
    })),
  };
}

// Returns '' when the data looks like a backup this version can read, else a message for the user.
function validateBackup(d) {
  if (!d || typeof d !== 'object' || d.app !== BACKUP_APP || !Array.isArray(d.tags) || !Array.isArray(d.bookmarks)) {
    return 'That file is not a SuperBookmarks backup.';
  }
  if (typeof d.version === 'number' && d.version > BACKUP_VERSION) {
    return 'That backup was made by a newer version of SuperBookmarks.';
  }
  return '';
}

/*
 * Work out what an import would do, without changing anything.
 *
 * current: bookmarks that exist now ({id, url, folderPath}); tags/tagMap: tags that exist now;
 * palette: [{hex}] the allowed tag colors.
 *
 * Tags are matched by name, ignoring case. A tag that does not exist yet is created with its old color,
 * or the first free palette color if that one is taken; if no color is free it is skipped.
 * A tagged bookmark in the file is matched to a current bookmark with the same URL; if the URL is
 * bookmarked in several folders, the copy in the same folder wins.
 */
function planImport({ data, current, tags, tagMap, palette }) {
  const hexes = palette.map((p) => p.hex.toUpperCase());
  const used = new Set(tags.map((t) => String(t.color).toUpperCase()));
  const existing = new Map(tags.map((t) => [lowerName(t.name), t]));

  // 1) Tags: existing, to create, or skipped.
  const newTags = [];                // [{name, color}]
  const skippedTags = [];            // names that cannot get a color
  const existingNames = [];          // names that already exist (display)
  const known = new Map();           // lower name -> 'existing' | 'new' | 'skipped'
  const consider = (rawName, rawColor) => {
    const name = cleanTagName(rawName);
    if (!name) return;
    const key = name.toLowerCase();
    if (known.has(key)) return;
    if (existing.has(key)) { known.set(key, 'existing'); existingNames.push(existing.get(key).name); return; }
    const want = String(rawColor || '').toUpperCase();
    let color = hexes.includes(want) && !used.has(want) ? want : hexes.find((h) => !used.has(h));
    if (!color) { known.set(key, 'skipped'); skippedTags.push(name); return; }
    used.add(color);
    known.set(key, 'new');
    newTags.push({ name, color });
  };
  for (const t of data.tags) if (t) consider(t.name, t.color);
  const entries = data.bookmarks.filter((b) => b && typeof b.url === 'string');
  for (const b of entries) for (const n of Array.isArray(b.tags) ? b.tags : []) consider(n);

  // 2) Bookmarks: match each tagged entry to an existing bookmark.
  const byUrl = new Map();
  for (const c of current) {
    const k = c.url.trim();
    if (!byUrl.has(k)) byUrl.set(k, []);
    byUrl.get(k).push(c);
  }
  const claimed = new Set();
  const wanted = new Map();          // bookmark id -> Set of lower-case tag names
  let taggedInFile = 0, found = 0, notFound = 0;
  for (const b of entries) {
    const names = (Array.isArray(b.tags) ? b.tags : []).map(cleanTagName).filter(Boolean);
    if (!names.length) continue;
    taggedInFile++;
    const cands = byUrl.get(b.url.trim());
    if (!cands) { notFound++; continue; }
    const fk = folderKey(b.folderPath);
    const pick =
      cands.find((c) => !claimed.has(c.id) && folderKey(c.folderPath) === fk) ||
      cands.find((c) => !claimed.has(c.id)) ||
      cands.find((c) => folderKey(c.folderPath) === fk) ||
      cands[0];
    claimed.add(pick.id);
    found++;
    if (!wanted.has(pick.id)) wanted.set(pick.id, new Set());
    for (const n of names) wanted.get(pick.id).add(n.toLowerCase());
  }

  // 3) Which (bookmark, tag) pairs are new?
  const assignments = [];            // [{bookmarkId, names: [lower names to add]}]
  let willAdd = 0, alreadyThere = 0;
  for (const [bookmarkId, names] of wanted) {
    const add = [];
    for (const n of names) {
      const state = known.get(n);
      if (state === 'skipped' || !state) continue;
      const ex = existing.get(n);
      if (ex && (tagMap[bookmarkId] || []).includes(ex.id)) { alreadyThere++; continue; }
      add.push(n);
    }
    if (add.length) { assignments.push({ bookmarkId, names: add }); willAdd += add.length; }
  }

  return {
    fileTagCount: data.tags.length,
    fileBookmarkCount: entries.length,
    taggedInFile, found, notFound,
    newTags, existingNames, skippedTags,
    assignments, willAdd, alreadyThere,
    nothingToDo: newTags.length === 0 && willAdd === 0,
  };
}

// Applies a plan to {tags, tagMap} in place. newId() makes tag ids.
function applyPlan(plan, store, newId) {
  const idByName = new Map(store.tags.map((t) => [lowerName(t.name), t.id]));
  for (const t of plan.newTags) {
    const id = newId();
    store.tags.push({ id, name: t.name, color: t.color });
    idByName.set(t.name.toLowerCase(), id);
  }
  let added = 0;
  const touched = new Set();
  for (const a of plan.assignments) {
    const arr = store.tagMap[a.bookmarkId] || (store.tagMap[a.bookmarkId] = []);
    for (const n of a.names) {
      const id = idByName.get(n);
      if (id && !arr.includes(id)) { arr.push(id); added++; touched.add(a.bookmarkId); }
    }
    if (!arr.length) delete store.tagMap[a.bookmarkId];
  }
  return { tagsCreated: plan.newTags.length, assignmentsAdded: added, bookmarksTouched: touched.size };
}

if (typeof module !== 'undefined') {
  module.exports = { buildBackup, validateBackup, planImport, applyPlan, MAX_TAG_NAME };
}
