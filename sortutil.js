'use strict';

/* Shared by the manager page and the "Send to Super Bookmarks" window. */

// Folders first, then the rest. mode 'name': A to Z (case-insensitive, natural numbers: 2 before 10).
// mode 'date': newest first by date added, ties by name.
function sortedChildIds(children, mode = 'name') {
  const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const byName = (a, b) => coll.compare(a.title || '', b.title || '') || coll.compare(a.url || '', b.url || '');
  return [...children]
    .sort((a, b) =>
      ((b.url == null) - (a.url == null)) ||
      (mode === 'date' ? (b.dateAdded || 0) - (a.dateAdded || 0) : 0) ||
      byName(a, b))
    .map((c) => c.id);
}

// Reorder a folder's children to match `order` using the fewest moves.
async function applyOrder(folderId, order) {
  const cur = (await chrome.bookmarks.getChildren(folderId)).map((c) => c.id);
  for (let i = 0; i < order.length; i++) {
    if (cur[i] === order[i]) continue;
    const from = cur.indexOf(order[i]);
    if (from < 0) continue;
    await chrome.bookmarks.move(order[i], { parentId: folderId, index: i });
    cur.splice(from, 1);
    cur.splice(i, 0, order[i]);
  }
}

// Fetch a folder's children and sort them. Returns the previous order for undo.
async function sortFolderById(folderId, mode = 'name') {
  const kids = await chrome.bookmarks.getChildren(folderId);
  const before = kids.map((k) => k.id);
  const sorted = sortedChildIds(kids, mode);
  const changed = sorted.some((id, i) => id !== before[i]);
  if (changed) await applyOrder(folderId, sorted);
  return { changed, before };
}

if (typeof module !== 'undefined') module.exports = { sortedChildIds };
