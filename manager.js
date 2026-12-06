'use strict';

/* =====================================================================
   Helpers
   ===================================================================== */
const store = {
  get(k, d) {
    try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; }
  },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* ignore */ } },
};

const fixUrl = (s) => { s = s.trim(); return /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s; };

/* =====================================================================
   State
   ===================================================================== */
const state = {
  root: null,
  byId: new Map(),
  view: { type: 'folder', id: store.get('sb.folder', '1') },
  lastFolder: store.get('sb.folder', '1'),
  selected: new Set(),
  anchor: null,
  cursor: null,
  expanded: new Set(store.get('sb.expanded', [])),
  visible: [],
  filter: 'all',
  groups: [],
  busy: 0,
  undo: null,
  tags: [],            // [{ id, name, color }]
  tagMap: {},          // bookmarkId -> [tagId]
  folderQuery: '',     // "Search within folder" text
  tagFilter: new Set(), // tag ids chosen in the toolbar
  gDiscover: { open: false, period: null }, // Discover next to the global search
  fDiscover: { open: false, period: null }, // Discover next to "Search within folder"
};

// Created once so typing in it survives toolbar re-renders.
let fsTimer;
const folderSearch = h('input', {
  type: 'search',
  id: 'fsearch',
  class: 'fsearch',
  placeholder: 'Search within folder',
  'aria-label': 'Search within folder',
  autocomplete: 'off',
  oninput: () => {
    state.folderQuery = folderSearch.value;
    syncClear();
    clearTimeout(fsTimer);
    fsTimer = setTimeout(renderMain, 100);
  },
});

// Red "Clear" button on the left of the folder search; visible only while a search term is entered.
const clearBtn = h('button', {
  class: 'btn clear',
  type: 'button',
  title: 'Clear the folder search',
  'aria-label': 'Clear folder search',
  text: 'Clear',
  hidden: true,
  onclick: () => {
    clearTimeout(fsTimer);
    folderSearch.value = '';
    state.folderQuery = '';
    syncClear();
    renderMain();
    folderSearch.focus();
  },
});
function syncClear() {
  clearBtn.hidden = state.folderQuery.trim() === '';
}

async function load() {
  const [root] = await chrome.bookmarks.getTree();
  state.root = root;
  state.byId = new Map();
  (function walk(n) { state.byId.set(n.id, n); (n.children || []).forEach(walk); })(root);
}

const byId = (id) => state.byId.get(id);
const isFolder = (n) => n.url == null;
const isRootNode = (n) => n.id === state.root.id;
const isTop = (n) => n.parentId === state.root.id;
function locked(n) {
  for (let x = n; x; x = byId(x.parentId)) if (x.unmodifiable) return true;
  return false;
}
const canModify = (n) => !!n && !isRootNode(n) && !isTop(n) && !locked(n);
const canAddInto = (f) => !!f && isFolder(f) && !isRootNode(f) && !locked(f);
function isInside(id, ancestorIds) {
  for (let n = byId(id); n; n = byId(n.parentId)) if (ancestorIds.has(n.id)) return true;
  return false;
}
const canDropInto = (folderId, ids) => canAddInto(byId(folderId)) && !isInside(folderId, new Set(ids));
function folderPath(id) {
  const parts = [];
  for (let n = byId(id); n && !isRootNode(n); n = byId(n.parentId)) parts.unshift(n.title || 'Untitled');
  return parts;
}
const orderedSel = () => state.visible.filter((id) => state.selected.has(id));

/* =====================================================================
   Tags (stored in chrome.storage.local, keyed by bookmark id)
   ===================================================================== */
const tagById = (id) => state.tags.find((t) => t.id === id);
const tagsOf = (bmId) => (state.tagMap[bmId] || []).map(tagById).filter(Boolean);

async function loadTags() {
  const r = await chrome.storage.local.get(['sb.tags', 'sb.tagmap']);
  state.tags = r['sb.tags'] || [];
  state.tagMap = r['sb.tagmap'] || {};
}
function saveTags() {
  return chrome.storage.local.set({ 'sb.tags': state.tags, 'sb.tagmap': state.tagMap });
}
// Forget tag assignments for bookmarks that no longer exist.
function pruneTagMap() {
  let changed = false;
  for (const id of Object.keys(state.tagMap)) {
    if (!state.byId.has(id)) { delete state.tagMap[id]; changed = true; }
  }
  if (changed) saveTags();
}
async function addTagToBookmark(bmId, tagId) {
  const arr = state.tagMap[bmId] || (state.tagMap[bmId] = []);
  if (!arr.includes(tagId)) arr.push(tagId);
  await saveTags();
  render();
}
async function removeTagFromBookmark(bmId, tagId) {
  const arr = (state.tagMap[bmId] || []).filter((x) => x !== tagId);
  if (arr.length) state.tagMap[bmId] = arr; else delete state.tagMap[bmId];
  await saveTags();
  render();
}

/* =====================================================================
   Refresh + busy handling
   ===================================================================== */
let refreshTimer;
function scheduleRefresh() {
  if (state.busy) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 80);
}
async function refresh() {
  await load();
  pruneTagMap();
  render();
}
async function withBusy(fn) {
  state.busy++;
  try { return await fn(); }
  catch (err) { toast(err && err.message ? err.message : String(err)); }
  finally {
    state.busy--;
    if (!state.busy) await refresh();
  }
}

/* =====================================================================
   Navigation
   ===================================================================== */
function persistExpanded() { store.set('sb.expanded', [...state.expanded]); }

function reveal(folderId) {
  for (let n = byId(byId(folderId)?.parentId); n && !isRootNode(n); n = byId(n.parentId)) state.expanded.add(n.id);
  persistExpanded();
}

function setView(v, selectId) {
  state.view = v;
  state.folderQuery = '';
  folderSearch.value = '';
  syncClear();
  state.tagFilter = new Set();
  state.fDiscover = { open: false, period: null };
  if (v.type !== 'search') state.gDiscover = { open: false, period: null };
  if (v.type !== 'search') $('#search').value = '';
  if (v.type === 'folder') {
    state.lastFolder = v.id;
    store.set('sb.folder', v.id);
    reveal(v.id);
  }
  state.selected = new Set(selectId ? [selectId] : []);
  state.anchor = state.cursor = selectId || null;
  render();
  if (selectId) scrollToRow(selectId);
  else $('#listwrap').scrollTop = 0;
}

function openFolder(id) {
  const n = byId(id);
  if (n && (n.children || []).some(isFolder)) { state.expanded.add(id); persistExpanded(); }
  setView({ type: 'folder', id });
}

function scrollToRow(id) {
  const el = $(`.row[data-id="${CSS.escape(id)}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
}

/* =====================================================================
   Rendering
   ===================================================================== */
function render() {
  renderSidebar();
  renderMain();
  renderHeaderDiscover();
}

/* ---------- sidebar ---------- */
function renderSidebar() {
  const nav = $('#tree');
  nav.replaceChildren();
  for (const n of state.root.children || []) if (isFolder(n)) nav.append(treeNode(n, 0));
}

function treeNode(n, depth) {
  const subs = (n.children || []).filter(isFolder);
  const open = state.expanded.has(n.id);
  const active = state.view.type === 'folder' && state.view.id === n.id;

  const row = h('div', {
    class: 't-row' + (active ? ' active' : '') + (open && subs.length ? ' open' : ''),
    role: 'treeitem',
    'aria-expanded': subs.length ? String(open) : null,
    style: `--depth:${depth}`,
    dataset: { id: n.id },
    draggable: canModify(n),
  },
    h('button', {
      class: 't-twist' + (subs.length ? '' : ' leaf'),
      tabIndex: -1,
      'aria-label': open ? 'Collapse folder' : 'Expand folder',
      onclick: (e) => {
        e.stopPropagation();
        open ? state.expanded.delete(n.id) : state.expanded.add(n.id);
        persistExpanded();
        renderSidebar();
      },
    }, ico('chevron', 'chev')),
    ico('folder'),
    h('span', { class: 't-name', text: n.title || 'Untitled' })
  );

  row.addEventListener('click', () => openFolder(n.id));
  row.addEventListener('contextmenu', (e) => rowMenu(e, n, true));
  row.addEventListener('dragstart', (e) => dragStart(e, n, true));
  row.addEventListener('dragend', dragEnd);
  row.addEventListener('dragover', (e) => {
    if (!drag || !canDropInto(n.id, drag.ids)) { clearMark(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    markEl(row, 'drop-into');
    if (!drag.fromTree && subs.length && !state.expanded.has(n.id)) {
      if (!expandTimer || expandTimer.id !== n.id) {
        clearTimeout(expandTimer && expandTimer.t);
        expandTimer = {
          id: n.id,
          t: setTimeout(() => { state.expanded.add(n.id); persistExpanded(); renderSidebar(); }, 650),
        };
      }
    }
  });
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    const ids = drag && drag.ids;
    clearMark();
    if (ids && canDropInto(n.id, ids)) moveItems(ids, n.id, null);
  });

  const wrap = h('div', { class: 't-node' }, row);
  if (open && subs.length) wrap.append(h('div', { role: 'group' }, subs.map((s) => treeNode(s, depth + 1))));
  return wrap;
}

/* ---------- main area ---------- */
function computeItems() {
  const v = state.view;
  if (v.type === 'folder') {
    let f = byId(v.id);
    if (!f || !isFolder(f)) {
      f = state.root.children[0];
      v.id = f.id;
      state.lastFolder = f.id;
    }
    const items = isFiltering()
      ? collectBookmarks(f).filter(matchesFilter)
      : [...(f.children || [])];
    if (state.fDiscover.period) items.sort((a, b) => b.dateAdded - a.dateAdded); // newest first
    return { items, folder: f };
  }
  // global search and/or Discover period
  const terms = (v.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const items = [];
  for (const n of state.byId.values()) {
    if (isRootNode(n)) continue;
    if (v.period && (isFolder(n) || !inPeriod(n, v.period))) continue;
    const hay = ((n.title || '') + ' ' + (n.url || '')).toLowerCase();
    if (terms.every((t) => hay.includes(t))) items.push(n);
  }
  if (v.period) items.sort((a, b) => b.dateAdded - a.dateAdded); // newest first
  return { items, folder: null };
}

const isFiltering = () =>
  state.view.type === 'folder' &&
  Boolean(state.folderQuery.trim() !== '' || state.tagFilter.size > 0 || state.fDiscover.period);

const inPeriod = (n, key) => {
  const [a, b] = periodRange(key);
  return n.dateAdded >= a && n.dateAdded < b;
};

function collectBookmarks(folder, out = []) {
  for (const c of folder.children || []) (isFolder(c) ? collectBookmarks(c, out) : out.push(c));
  return out;
}

function matchesFilter(n) {
  if (state.fDiscover.period && !inPeriod(n, state.fDiscover.period)) return false;
  const terms = state.folderQuery.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length) {
    const hay = ((n.title || '') + ' ' + (n.url || '') + ' ' + tagsOf(n.id).map((t) => t.name).join(' ')).toLowerCase();
    if (!terms.every((t) => hay.includes(t))) return false;
  }
  if (state.tagFilter.size) {
    const ids = state.tagMap[n.id] || [];
    if (!ids.some((id) => state.tagFilter.has(id))) return false;
  }
  return true;
}

const shownGroups = () => state.groups.filter((g) => state.filter === 'all' || g.type === state.filter);

function renderMain() {
  const v = state.view;
  const list = $('#list');
  list.replaceChildren();
  let items = [], folder = null, shown = [];

  if (v.type === 'dupes') {
    state.groups = groupDuplicates([...state.byId.values()].filter((n) => n.url));
    shown = shownGroups();
    state.visible = shown.flatMap((g) => g.items.map((n) => n.id));
  } else {
    ({ items, folder } = computeItems());
    state.visible = items.map((n) => n.id);
  }

  const vis = new Set(state.visible);
  state.selected = new Set([...state.selected].filter((id) => vis.has(id)));
  if (state.anchor && !vis.has(state.anchor)) state.anchor = null;
  if (state.cursor && !vis.has(state.cursor)) state.cursor = null;

  renderCrumbs(folder, items.length);
  renderBar();
  list.classList.toggle('is-dupes', v.type === 'dupes');
  if (v.type === 'dupes') renderDupeList(list, shown);
  else renderItemList(list, items);
}

function renderCrumbs(folder, count) {
  const el = $('#crumbs');
  el.replaceChildren();
  const v = state.view;
  if (v.type === 'folder' && folder) {
    const chain = [];
    for (let n = folder; n && !isRootNode(n); n = byId(n.parentId)) chain.unshift(n);
    chain.forEach((n, i) => {
      const last = i === chain.length - 1;
      if (last) {
        el.append(h('h1', { class: 'crumb-current', text: n.title || 'Untitled' }));
      } else {
        el.append(
          h('button', { class: 'crumb', text: n.title || 'Untitled', onclick: () => setView({ type: 'folder', id: n.id }) }),
          h('span', { class: 'crumb-sep', 'aria-hidden': 'true', text: '›' })
        );
      }
    });
    el.append(h('span', { class: 'crumb-count', text: isFiltering() ? plural(count, 'match') : plural(count, 'item') }));
  } else if (v.type === 'search') {
    const label = v.period ? PERIODS.find((p) => p.key === v.period).label.toLowerCase() : '';
    el.append(
      h('h1', { class: 'crumb-current', text: v.q ? 'Search results' : 'Discover' }),
      h('span', {
        class: 'crumb-count',
        text: plural(count, 'match') + (v.q ? ` for “${v.q}”` : '') + (label ? `, ${label}` : ''),
      })
    );
  } else {
    el.append(h('h1', { class: 'crumb-current', text: 'Duplicate bookmarks' }));
  }
}

const btn = (label, o = {}) =>
  h('button', { class: 'btn' + (o.kind ? ' ' + o.kind : ''), type: 'button', disabled: !!o.disabled, title: o.title, onclick: o.onClick },
    o.icon ? ico(o.icon) : null,
    h('span', { text: label }));

function segmented(options, value, onChange) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter duplicates' },
    options.map((o) =>
      h('button', {
        type: 'button',
        class: 'seg-btn' + (o.value === value ? ' on' : ''),
        'aria-pressed': String(o.value === value),
        text: o.label,
        onclick: () => onChange(o.value),
      })
    ));
}

/* ---------- Discover: the D icon + single-choice period pills ---------- */
function periodTitle(key) {
  const [a] = periodRange(key);
  return key === 'yesterday' ? `Added on ${fmtShortDate(a)}` : `Added since ${fmtShortDate(a)}`;
}

function periodPills(d, onChange) {
  return h('div', { class: 'disc-pills', role: 'group', 'aria-label': 'Added within' },
    PERIODS.map((p) =>
      h('button', {
        class: 'tag disc-pill',
        type: 'button',
        'aria-pressed': String(d.period === p.key),
        title: periodTitle(p.key),
        text: p.label,
        onclick: () => { d.period = d.period === p.key ? null : p.key; onChange(); },
      })));
}

function discoverBtn(d, small, onToggle) {
  return h('button', {
    class: 'iconbtn dbtn' + (small ? ' sm' : '') + (d.open ? ' on' : ''),
    type: 'button',
    'aria-pressed': String(d.open),
    'aria-label': 'Discover',
    title: 'Discover: find bookmarks added recently',
    text: 'D',
    onclick: onToggle,
  });
}

// Global search + Discover period decide whether we are in the "search" view.
let searchTimer;
function applyGlobalSearch() {
  const q = $('#search').value.trim();
  const period = state.gDiscover.period;
  if (q || period) {
    state.view = { type: 'search', q, period };
    state.selected = new Set();
    state.anchor = state.cursor = null;
    render();
  } else if (state.view.type === 'search') {
    const keep = { ...state.gDiscover };
    setView({ type: 'folder', id: state.lastFolder });
    state.gDiscover = keep;
    renderHeaderDiscover();
  } else {
    renderHeaderDiscover();
  }
}

function renderHeaderDiscover() {
  const d = state.gDiscover;
  const btn = $('#btnDiscover');
  btn.classList.toggle('on', d.open);
  btn.setAttribute('aria-pressed', String(d.open));
  const box = $('#gPills');
  box.hidden = !d.open;
  box.replaceChildren();
  if (d.open) box.append(...periodPills(d, applyGlobalSearch).childNodes);
}

const filterPill = (t) =>
  h('button', {
    class: 'tag',
    type: 'button',
    style: tagStyle(t),
    'aria-pressed': String(state.tagFilter.has(t.id)),
    title: `Show bookmarks tagged “${t.name}”`,
    text: t.name,
    onclick: () => {
      state.tagFilter.has(t.id) ? state.tagFilter.delete(t.id) : state.tagFilter.add(t.id);
      renderMain();
    },
  });

function renderBar() {
  const bar = $('#bar');
  const hadFocus = document.activeElement === folderSearch;
  const selStart = folderSearch.selectionStart, selEnd = folderSearch.selectionEnd;
  bar.replaceChildren();
  const v = state.view;

  const dupBtn = btn('Find duplicates', {
    icon: 'copy',
    kind: 'primary',
    onClick: () => { state.filter = 'all'; setView({ type: 'dupes' }); },
  });

  if (v.type === 'folder') {
    const f = byId(v.id);
    const canAdd = canAddInto(f);
    bar.append(
      h('div', { class: 'sortgroup', role: 'group', 'aria-label': 'Sort' },
        h('span', { class: 'sortlabel', text: 'Sort' }),
        h('div', { class: 'btnpair' },
          btn('A to Z', {
            disabled: !canAdd || (f.children || []).length < 2,
            title: 'Sort this folder by name, A to Z (folders first)',
            onClick: () => sortFolder(f.id, 'name'),
          }),
          btn('By Date', {
            disabled: !canAdd || (f.children || []).length < 2,
            title: 'Sort this folder by date added, newest first (folders first)',
            onClick: () => sortFolder(f.id, 'date'),
          }))),
      btn('New folder', { icon: 'folderPlus', disabled: !canAdd, onClick: () => newFolder(f.id) }),
      btn('Add bookmark', { icon: 'plus', disabled: !canAdd, onClick: () => addBookmark(f.id) })
    );
    for (const t of state.tags) bar.append(filterPill(t));
    syncClear();
    const fd = state.fDiscover;
    bar.append(h('div', { class: 'bar-right' },
      fd.open ? periodPills(fd, renderMain) : null,
      discoverBtn(fd, true, () => {
        fd.open = !fd.open;
        if (!fd.open) fd.period = null;
        renderMain();
      }),
      clearBtn, folderSearch, dupBtn));
  } else if (v.type === 'dupes') {
    const ex = state.groups.filter((g) => g.type === 'exact').length;
    const ne = state.groups.length - ex;
    bar.append(
      segmented(
        [
          { value: 'all', label: `All (${state.groups.length})` },
          { value: 'exact', label: `Exact (${ex})` },
          { value: 'near', label: `Near (${ne})` },
        ],
        state.filter,
        (val) => { state.filter = val; state.selected = new Set(); state.anchor = state.cursor = null; renderMain(); }
      ),
      btn('Select extras', {
        icon: 'check',
        disabled: !shownGroups().length,
        title: 'Select every copy except the oldest in each set',
        onClick: selectExtras,
      }),
      h('div', { class: 'bar-right' },
        btn('Back to folders', { onClick: () => setView({ type: 'folder', id: state.lastFolder }) }))
    );
  } else {
    bar.append(h('div', { class: 'bar-right' }, dupBtn));
  }

  renderSelBar();
  if (hadFocus && folderSearch.isConnected) {
    folderSearch.focus();
    try { folderSearch.setSelectionRange(selStart, selEnd); } catch (_) { /* ignore */ }
  }
}

// Floating bar at the bottom of the list, shown while something is selected.
function renderSelBar() {
  const el = $('#selbar');
  const n = state.selected.size;
  el.replaceChildren();
  el.hidden = n === 0;
  if (!n) return;
  el.append(
    h('span', { class: 'count', text: `${n} selected` }),
    btn('Move to…', { icon: 'move', onClick: () => moveDialog(orderedSel()) }),
    btn('Delete', { icon: 'trash', kind: 'danger', onClick: () => deleteNodes(orderedSel()) }),
    btn('Clear', { onClick: clearSel })
  );
}

function emptyState(title, text) {
  return h('div', { class: 'empty' }, h('h2', { text: title }), h('p', { text }));
}

function renderItemList(list, items) {
  if (!items.length) {
    list.append(
      isFiltering()
        ? emptyState('No matches in this folder', 'Try different words, or switch off a tag or period filter.')
        : state.view.type === 'search'
          ? (state.view.period
              ? emptyState('Nothing added in this period', 'Pick a longer period, or clear the search words.')
              : emptyState('No matches', 'Try a different word, or part of a URL.'))
          : emptyState('This folder is empty', 'Drag bookmarks here, or choose Add bookmark.')
    );
    return;
  }
  const frag = document.createDocumentFragment();
  for (const n of items) frag.append(itemRow(n, { showPath: state.view.type === 'search', relativeTo: isFiltering() ? state.view.id : null }));
  list.append(frag);
}

function renderDupeList(list, shown) {
  const all = state.groups;
  if (!all.length) {
    list.append(emptyState('No duplicates found', 'Every bookmark points to a different page.'));
    return;
  }
  const extras = all.reduce((s, g) => s + g.items.length - 1, 0);
  list.append(
    h('div', { class: 'dupe-head' },
      h('p', { class: 'sum', text: `${plural(all.length, 'set')} of duplicates, ${plural(extras, 'extra bookmark')} you can remove.` }),
      h('p', { class: 'hint', text: 'Highlighted text in a URL is where the copies differ. Copies are listed oldest first, and “Select extras” keeps the oldest one in each set.' })
    )
  );
  if (!shown.length) {
    list.append(emptyState(`No ${state.filter} duplicates`, 'Switch the filter above to see the others.'));
    return;
  }
  for (const g of shown) {
    const head = h('div', { class: 'g-head' },
      h('span', { class: 'pill ' + g.type, text: g.type === 'exact' ? 'Exact' : 'Near' }),
      h('span', { class: 'g-count', text: `${g.items.length} bookmarks` }),
      h('span', {
        class: 'g-why',
        text: g.type === 'exact' ? 'Same URL' : 'Differ by ' + (g.reasons.join(', ') || 'URL details'),
      }),
      h('span', { class: 'g-spacer' }),
      btn('Keep oldest', { onClick: () => keepOnly(g, 'oldest') }),
      btn('Keep newest', { onClick: () => keepOnly(g, 'newest') })
    );
    list.append(
      h('section', { class: 'group' }, head,
        g.items.map((n, i) => itemRow(n, { showPath: true, urlParts: g.parts[i] })))
    );
  }
}

function favicon(url) {
  const src = new URL(chrome.runtime.getURL('/_favicon/'));
  src.searchParams.set('pageUrl', url);
  src.searchParams.set('size', '32');
  const img = h('img', { class: 'fav', width: 16, height: 16, alt: '', loading: 'lazy', src: src.toString() });
  img.addEventListener('error', () => img.replaceWith(ico('globe')));
  return img;
}

function pathBtn(label, n) {
  return h('button', {
    class: 'path',
    type: 'button',
    title: 'Show in its folder',
    text: label,
    onclick: (e) => { e.stopPropagation(); setView({ type: 'folder', id: n.parentId }, n.id); },
  });
}

function relPath(n, folderId) {
  const parts = [];
  for (let p = byId(n.parentId); p && p.id !== folderId && !isRootNode(p); p = byId(p.parentId)) parts.unshift(p.title || 'Untitled');
  return parts;
}

function rowTag(t, n) {
  return h('span', { class: 'tag', style: tagStyle(t) },
    h('span', { text: t.name }),
    h('button', {
      class: 'tag-x',
      type: 'button',
      title: 'Remove tag',
      'aria-label': `Remove tag ${t.name}`,
      onclick: (e) => { e.stopPropagation(); removeTagFromBookmark(n.id, t.id); },
    }, ico('x', '', 9)));
}

function addTagBtn(n) {
  const b = h('button', {
    class: 'addtag',
    type: 'button',
    'aria-label': 'Add tag',
    onclick: (e) => { e.stopPropagation(); openTagMenu(b, n); },
  }, ico('plus', '', 10), h('span', { text: 'Add tag' }));
  return b;
}

function openTagMenu(anchor, n) {
  hideMenu();
  const have = new Set(state.tagMap[n.id] || []);
  const avail = state.tags.filter((t) => !have.has(t.id));
  const m = h('div', { class: 'menu tagmenu', role: 'menu' },
    avail.length
      ? avail.map((t) =>
          h('button', {
            class: 'menu-item',
            type: 'button',
            role: 'menuitem',
            'aria-label': t.name,
            onclick: () => { hideMenu(); addTagToBookmark(n.id, t.id); },
          }, h('span', { class: 'tag', style: tagStyle(t), text: t.name })))
      : h('div', { class: 'menu-note', text: state.tags.length ? 'All tags are already on this bookmark.' : 'No tags yet.' }),
    h('div', { class: 'menu-sep' }),
    h('button', { class: 'menu-item', type: 'button', role: 'menuitem', text: 'Manage tags…', onclick: () => { hideMenu(); openTagManager(); } })
  );
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  const mr = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.right - mr.width, innerWidth - mr.width - 8)) + 'px';
  m.style.top = (r.bottom + 6 + mr.height > innerHeight - 8 ? Math.max(8, r.top - mr.height - 6) : r.bottom + 6) + 'px';
  menuEl = m;
}

function itemRow(n, opts = {}) {
  const folder = isFolder(n);
  const sel = state.selected.has(n.id);
  const title = n.title || (folder ? 'Untitled folder' : n.url);

  const sub = folder
    ? h('div', { class: 'sub', text: plural((n.children || []).length, 'item') })
    : h('div', { class: 'sub url', title: !opts.urlParts && shortUrl(n.url) !== n.url ? n.url : null },
        opts.urlParts
          ? [opts.urlParts[0], opts.urlParts[1] ? h('mark', { text: opts.urlParts[1] }) : null]  // duplicates view: full URL
          : shortUrl(n.url));

  const meta = [];
  if (opts.showPath) {
    meta.push(pathBtn(folderPath(n.parentId).join(' › ') || '—', n));
  } else if (opts.relativeTo) {
    const parts = relPath(n, opts.relativeTo);
    if (parts.length) meta.push(pathBtn(parts.join(' › '), n));
  }
  if (!folder) {
    for (const t of tagsOf(n.id)) meta.push(rowTag(t, n));
    meta.push(addTagBtn(n));
    meta.push(h('span', { class: 'date', text: fmtShortDate(n.dateAdded) }));
  }

  const row = h('div', {
    class: 'row' + (sel ? ' selected' : '') + (folder ? ' is-folder' : ''),
    role: 'option',
    'aria-selected': String(sel),
    dataset: { id: n.id },
    draggable: canModify(n),
  },
    h('input', { type: 'checkbox', class: 'cb', checked: sel, tabIndex: -1, 'aria-label': 'Select ' + title }),
    h('span', { class: 'lead' }, folder ? ico('folder') : favicon(n.url)),
    h('div', { class: 'cell-main' },
      h('div', { class: 'title', text: title }),
      sub),
    h('div', { class: 'cell-meta' }, meta)
  );
  wireRow(row, n);
  return row;
}

/* =====================================================================
   Selection
   ===================================================================== */
function handleSelect(id, e, fromCheckbox) {
  const vis = state.visible;
  const additive = e.ctrlKey || e.metaKey || fromCheckbox;
  if (e.shiftKey && state.anchor && vis.includes(state.anchor)) {
    const a = vis.indexOf(state.anchor), b = vis.indexOf(id);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    if (!additive) state.selected = new Set();
    vis.slice(lo, hi + 1).forEach((x) => state.selected.add(x));
  } else if (additive) {
    state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
    state.anchor = id;
  } else {
    state.selected = new Set([id]);
    state.anchor = id;
  }
  state.cursor = id;
  syncSelectionUI();
}

function syncSelectionUI() {
  for (const el of $$('.row')) {
    const on = state.selected.has(el.dataset.id);
    el.classList.toggle('selected', on);
    el.setAttribute('aria-selected', String(on));
    const cb = $('.cb', el);
    if (cb) cb.checked = on;
  }
  renderSelBar();
}

function clearSel() {
  state.selected = new Set();
  state.anchor = state.cursor = null;
  syncSelectionUI();
}

function selectExtras() {
  state.selected = new Set();
  for (const g of shownGroups()) g.items.slice(1).forEach((n) => state.selected.add(n.id));
  syncSelectionUI();
}

function keepOnly(g, which) {
  const keep = which === 'newest' ? g.items[g.items.length - 1] : g.items[0];
  for (const n of g.items) n.id === keep.id ? state.selected.delete(n.id) : state.selected.add(n.id);
  syncSelectionUI();
}

function moveCursor(delta, extend) {
  const vis = state.visible;
  if (!vis.length) return;
  let i = vis.indexOf(state.cursor != null ? state.cursor : state.anchor);
  i = i < 0 ? (delta > 0 ? 0 : vis.length - 1) : Math.min(vis.length - 1, Math.max(0, i + delta));
  const id = vis[i];
  if (extend && state.anchor && vis.includes(state.anchor)) {
    const a = vis.indexOf(state.anchor);
    const [lo, hi] = a < i ? [a, i] : [i, a];
    state.selected = new Set(vis.slice(lo, hi + 1));
  } else {
    state.selected = new Set([id]);
    state.anchor = id;
  }
  state.cursor = id;
  syncSelectionUI();
  scrollToRow(id);
}

/* =====================================================================
   Row events + drag and drop
   ===================================================================== */
let drag = null;
let marked = null;
let expandTimer = null;

function markEl(el, cls) {
  if (marked && marked.el === el && marked.cls === cls) return;
  clearMark();
  el.classList.add(cls);
  marked = { el, cls };
}
function clearMark() {
  if (marked) { marked.el.classList.remove(marked.cls); marked = null; }
  if (expandTimer && !drag) { clearTimeout(expandTimer.t); expandTimer = null; }
}

function dragStart(e, n, fromTree) {
  let ids;
  if (fromTree) ids = [n.id];
  else if (state.selected.has(n.id)) ids = orderedSel();
  else {
    ids = [n.id];
    state.selected = new Set([n.id]);
    state.anchor = state.cursor = n.id;
    syncSelectionUI();
  }
  ids = ids.filter((id) => canModify(byId(id)));
  if (!ids.length) { e.preventDefault(); return; }
  drag = { ids, fromTree: !!fromTree };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', ids.join(','));
  if (ids.length > 1) {
    const ghost = h('div', { class: 'drag-ghost', text: plural(ids.length, 'item') });
    document.body.append(ghost);
    e.dataTransfer.setDragImage(ghost, 12, 12);
    setTimeout(() => ghost.remove(), 0);
  }
  document.body.classList.add('dragging');
}

function dragEnd() {
  drag = null;
  clearTimeout(expandTimer && expandTimer.t);
  expandTimer = null;
  clearMark();
  document.body.classList.remove('dragging');
}

function rowDropPos(e, row, n) {
  if (!drag || drag.ids.includes(n.id)) return null;
  const folder = isFolder(n);
  let pos;
  if (state.view.type !== 'folder' || isFiltering()) {
    pos = folder ? 'into' : null;
  } else {
    const r = row.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    pos = folder ? (y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into') : (y < 0.5 ? 'before' : 'after');
  }
  if (!pos) return null;
  if (pos === 'into') return canDropInto(n.id, drag.ids) ? pos : null;
  return canDropInto(n.parentId, drag.ids) ? pos : null;
}

async function dropAt(n, pos, ids) {
  if (pos === 'into') return moveItems(ids, n.id, null);
  let before = n.id;
  if (pos === 'after') {
    const sibs = byId(n.parentId).children;
    const i = sibs.findIndex((s) => s.id === n.id);
    const next = sibs.slice(i + 1).find((s) => !ids.includes(s.id));
    before = next ? next.id : null;
  }
  return moveItems(ids, n.parentId, before);
}

function wireRow(row, n) {
  row.addEventListener('mousedown', (e) => { if (e.shiftKey) e.preventDefault(); });
  row.addEventListener('click', (e) => {
    if (e.target.closest('.path, .tag-x, .addtag')) return;
    handleSelect(n.id, e, e.target.classList.contains('cb'));
  });
  row.addEventListener('dblclick', (e) => {
    if (e.target.closest('button,input')) return;
    openNode(n);
  });
  row.addEventListener('contextmenu', (e) => rowMenu(e, n, false));
  row.addEventListener('dragstart', (e) => dragStart(e, n, false));
  row.addEventListener('dragend', dragEnd);
  row.addEventListener('dragover', (e) => {
    e.stopPropagation();
    const pos = rowDropPos(e, row, n);
    if (!pos) { clearMark(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    markEl(row, 'drop-' + pos);
  });
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = rowDropPos(e, row, n);
    const ids = drag && drag.ids;
    clearMark();
    if (pos && ids) dropAt(n, pos, ids);
  });
}

function wireListBackground() {
  const wrap = $('#listwrap');
  wrap.addEventListener('dragover', (e) => {
    if (!drag || state.view.type !== 'folder' || !canDropInto(state.view.id, drag.ids)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    markEl(wrap, 'drop-list');
  });
  wrap.addEventListener('drop', (e) => {
    e.preventDefault();
    const ids = drag && drag.ids;
    clearMark();
    if (ids && state.view.type === 'folder' && canDropInto(state.view.id, ids)) moveItems(ids, state.view.id, null);
  });
  wrap.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.row')) return;
    if (state.view.type !== 'folder') return;
    const f = byId(state.view.id);
    showMenu(e, [
      { label: 'New folder…', run: () => newFolder(f.id), disabled: !canAddInto(f) },
      { label: 'Add bookmark…', run: () => addBookmark(f.id), disabled: !canAddInto(f) },
      { sep: true },
      { label: 'Sort A to Z', run: () => sortFolder(f.id, 'name'), disabled: !canAddInto(f) || (f.children || []).length < 2 },
      { label: 'Sort by date', run: () => sortFolder(f.id, 'date'), disabled: !canAddInto(f) || (f.children || []).length < 2 },
    ]);
  });
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.id === 'list') clearSel(); });
}

/* =====================================================================
   Operations
   ===================================================================== */
function openUrl(url, active = true) {
  chrome.tabs.create({ url, active }).catch((err) => toast(err.message));
}
function openNode(n) {
  if (isFolder(n)) setView({ type: 'folder', id: n.id });
  else openUrl(n.url);
}

// Move `ids` into `parentId`, placed before `beforeId` (or at the end when null).
async function moveItems(ids, parentId, beforeId) {
  await withBusy(async () => {
    for (const id of ids) {
      let index;
      if (beforeId) {
        const kids = await chrome.bookmarks.getChildren(parentId);
        const i = kids.findIndex((k) => k.id === beforeId);
        if (i >= 0) index = i;
      }
      await chrome.bookmarks.move(id, index === undefined ? { parentId } : { parentId, index });
    }
  });
}

async function sortFolder(id, mode = 'name') {
  const f = byId(id);
  const before = f.children.map((c) => c.id);
  const sorted = sortedChildIds(f.children, mode);
  const how = mode === 'date' ? 'by date, newest first' : 'A to Z';
  if (sorted.every((x, i) => x === before[i])) { toast(`Already sorted ${how}`); return; }
  await withBusy(() => applyOrder(id, sorted));
  state.undo = { run: () => applyOrder(id, before) };
  toast(`Sorted “${f.title}” ${how}`, { action: 'Undo', onAction: runUndo });
}

async function restoreNode(snap, parentId, index, idMap) {
  const made = await chrome.bookmarks.create({ parentId, index, title: snap.title, url: snap.url });
  idMap[snap.id] = made.id;
  for (const c of snap.children || []) await restoreNode(c, made.id, undefined, idMap);
}

async function deleteNodes(ids) {
  let nodes = ids.map(byId).filter(canModify);
  const set = new Set(nodes.map((n) => n.id));
  nodes = nodes.filter((n) => {
    for (let p = byId(n.parentId); p; p = byId(p.parentId)) if (set.has(p.id)) return false;
    return true;
  });
  if (!nodes.length) return;

  const snaps = [];
  for (const n of nodes) snaps.push((await chrome.bookmarks.getSubTree(n.id))[0]);
  // Remember tags so Undo can give them back (restored bookmarks get new ids).
  const tagSnap = {};
  (function collect(x) {
    if (x.url != null && (state.tagMap[x.id] || []).length) tagSnap[x.id] = [...state.tagMap[x.id]];
    (x.children || []).forEach(collect);
  })({ children: snaps });
  await withBusy(async () => {
    for (const s of snaps) {
      if (s.url != null) await chrome.bookmarks.remove(s.id);
      else await chrome.bookmarks.removeTree(s.id);
    }
  });
  const ordered = [...snaps].sort((a, b) => (a.parentId < b.parentId ? -1 : a.parentId > b.parentId ? 1 : a.index - b.index));
  state.undo = {
    run: async () => {
      const idMap = {};
      for (const s of ordered) await restoreNode(s, s.parentId, s.index, idMap);
      let any = false;
      for (const [oldId, ids] of Object.entries(tagSnap)) {
        if (idMap[oldId]) { state.tagMap[idMap[oldId]] = ids.filter(tagById); any = true; }
      }
      if (any) await saveTags();
    },
  };
  toast(`Deleted ${plural(snaps.length, 'item')}`, { action: 'Undo', onAction: runUndo });
}

async function runUndo() {
  const u = state.undo;
  if (!u) return;
  state.undo = null;
  await withBusy(u.run);
  toast('Restored');
}

async function newFolder(parentId) {
  const v = await formDialog({
    title: 'New folder',
    submitLabel: 'Create folder',
    fields: [{ name: 'title', label: 'Name', value: '', required: true }],
  });
  if (!v) return;
  await withBusy(async () => {
    const made = await chrome.bookmarks.create({ parentId, title: v.title.trim() });
    state.selected = new Set([made.id]);
  });
}

async function addBookmark(parentId) {
  const picker = createTagPicker({ state, openManager: openTagManager });
  const v = await formDialog({
    title: 'Add bookmark',
    submitLabel: 'Save',
    fields: [
      { name: 'title', label: 'Name', value: '' },
      { name: 'url', label: 'URL', value: '', required: true },
    ],
    extra: h('div', { class: 'field' }, h('span', { text: 'Tags (optional)' }), picker.el),
  });
  if (!v) return;
  const tagIds = picker.selected();
  await withBusy(async () => {
    const url = fixUrl(v.url);
    const made = await chrome.bookmarks.create({ parentId, title: v.title.trim() || url, url });
    if (tagIds.length) { state.tagMap[made.id] = tagIds; await saveTags(); }
    state.selected = new Set([made.id]);
  });
}

async function editNode(n) {
  const bm = !isFolder(n);
  const v = await formDialog({
    title: bm ? 'Edit bookmark' : 'Rename folder',
    submitLabel: 'Save',
    fields: bm
      ? [{ name: 'title', label: 'Name', value: n.title }, { name: 'url', label: 'URL', value: n.url, required: true }]
      : [{ name: 'title', label: 'Name', value: n.title, required: true }],
  });
  if (!v) return;
  const changes = { title: v.title.trim() };
  if (bm) changes.url = fixUrl(v.url);
  await withBusy(() => chrome.bookmarks.update(n.id, changes));
}

async function moveDialog(ids) {
  if (!ids.length) return;
  const target = await pickFolder(ids);
  if (!target) return;
  const dest = byId(target);
  await moveItems(ids, target, null);
  toast(`Moved ${plural(ids.length, 'item')} to “${dest.title}”`, {
    action: 'Open folder',
    onAction: () => setView({ type: 'folder', id: target }),
  });
}

/* =====================================================================
   Open in a tab group / send to Google Calendar
   ===================================================================== */

// The tab group is named after the folder the bookmarks are in (the first one's folder
// if they come from several folders, e.g. in search results).
async function openInTabGroup(bms) {
  if (bms.length > 10 && !confirm(`Open ${bms.length} tabs in a new tab group?`)) return;
  const parent = byId(bms[0].parentId);
  const name = (parent && parent.title) || 'Bookmarks';
  try {
    const win = await chrome.windows.getCurrent();
    const tabIds = [];
    for (const b of bms) {
      try {
        const t = await chrome.tabs.create({ url: b.url, active: false, windowId: win.id });
        tabIds.push(t.id);
      } catch (_) { /* a URL Chrome refuses to open is skipped */ }
    }
    if (!tabIds.length) { toast('None of these bookmarks could be opened.'); return; }
    const groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId: win.id } });
    await chrome.tabGroups.update(groupId, { title: name });
    toast(`Opened ${plural(tabIds.length, 'tab')} in the group “${name}”`);
  } catch (err) {
    toast(err && err.message ? err.message : String(err));
  }
}

// Opens Google Calendar's "create event" page, prefilled. No sign-in is needed from the
// extension; Calendar asks the user to sign in itself if they are not already.
function sendToCalendar(bms) {
  const folders = new Set(bms.map((b) => (byId(b.parentId) || {}).title || ''));
  const folder = folders.size === 1 ? [...folders][0] : '';
  const { url } = calendarUrl(bms.map((b) => ({ title: b.title, url: b.url })), { folder });
  chrome.tabs.create({ url }).catch((err) => toast(err.message));
}

/* =====================================================================
   Context menu
   ===================================================================== */
let menuEl = null;
function hideMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }

function showMenu(e, items) {
  e.preventDefault();
  hideMenu();
  const m = h('div', { class: 'menu', role: 'menu' },
    items.map((it) =>
      it.sep
        ? h('div', { class: 'menu-sep' })
        : h('button', {
            class: 'menu-item' + (it.danger ? ' danger' : ''),
            role: 'menuitem',
            type: 'button',
            disabled: !!it.disabled,
            text: it.label,
            onclick: () => { hideMenu(); it.run(); },
          })
    ));
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(e.clientX, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(e.clientY, innerHeight - r.height - 8)) + 'px';
  menuEl = m;
}

function rowMenu(e, n, fromTree) {
  if (!fromTree && !state.selected.has(n.id)) {
    state.selected = new Set([n.id]);
    state.anchor = state.cursor = n.id;
    syncSelectionUI();
  }
  const ids = fromTree ? [n.id] : orderedSel();
  const nodes = ids.map(byId);
  const single = nodes.length === 1 ? nodes[0] : null;
  const allMod = nodes.every(canModify);
  const items = [];

  if (single && !isFolder(single)) {
    items.push(
      { label: 'Open in new tab', run: () => openUrl(single.url) },
      { label: 'Copy URL', run: () => navigator.clipboard.writeText(single.url).then(() => toast('URL copied')) },
      { label: 'Edit…', run: () => editNode(single), disabled: !canModify(single) }
    );
  } else if (single) {
    items.push(
      { label: 'Open folder', run: () => openFolder(single.id) },
      { label: 'Rename…', run: () => editNode(single), disabled: !canModify(single) },
      { label: 'New subfolder…', run: () => newFolder(single.id), disabled: !canAddInto(single) },
      { label: 'Sort A to Z', run: () => sortFolder(single.id, 'name'), disabled: !canAddInto(single) || (single.children || []).length < 2 },
      { label: 'Sort by date', run: () => sortFolder(single.id, 'date'), disabled: !canAddInto(single) || (single.children || []).length < 2 }
    );
  } else {
    const bms = nodes.filter((x) => !isFolder(x));
    if (bms.length) {
      items.push({
        label: `Open ${bms.length} in new tabs`,
        run: () => {
          if (bms.length > 10 && !confirm(`Open ${bms.length} tabs?`)) return;
          bms.forEach((x) => openUrl(x.url, false));
        },
      });
    }
  }
  const taggable = nodes.filter((x) => !isFolder(x));
  if (taggable.length) {
    items.push(
      { label: 'Open in tab group', run: () => openInTabGroup(taggable) },
      {
        label: `Send to Google Calendar – Create event for ${plural(taggable.length, 'item')}`,
        run: () => sendToCalendar(taggable),
      });
    items.push({
      label: taggable.length > 1 ? `Add tags to ${taggable.length} bookmarks…` : 'Add tags…',
      run: () => bulkTagDialog(taggable.map((x) => x.id)),
    });
  }
  if (items.length) items.push({ sep: true });
  items.push(
    { label: 'Move to…', run: () => moveDialog(ids), disabled: !allMod },
    { label: 'Delete', danger: true, run: () => deleteNodes(ids), disabled: !allMod }
  );
  showMenu(e, items);
}

/* =====================================================================
   Dialogs + toast
   ===================================================================== */
function formDialog({ title, fields, submitLabel, extra }) {
  return new Promise((resolve) => {
    const form = h('form', { method: 'dialog' },
      h('h2', { text: title }),
      fields.map((f) =>
        h('label', { class: 'field' },
          h('span', { text: f.label }),
          h('input', { type: 'text', name: f.name, value: f.value || '', required: !!f.required, autocomplete: 'off' }))),
      extra || null,
      h('div', { class: 'dlg-actions' },
        h('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: () => dlg.close('cancel') }),
        h('button', { class: 'btn primary', value: 'ok', text: submitLabel }))
    );
    const dlg = h('dialog', { class: 'dlg' }, form);
    document.body.append(dlg);
    dlg.addEventListener('close', () => {
      const vals = dlg.returnValue === 'ok' ? Object.fromEntries(new FormData(form)) : null;
      dlg.remove();
      resolve(vals);
    });
    dlg.showModal();
    const first = $('input', dlg);
    first.focus();
    first.select();
  });
}

function pickFolder(ids) {
  return new Promise((resolve) => {
    const moving = new Set(ids);
    let chosen = null;
    const rows = [];
    const ok = h('button', { type: 'button', class: 'btn primary', disabled: true, text: 'Move here', onclick: () => dlg.close('ok') });
    const pick = (id, row) => {
      chosen = id;
      rows.forEach((r) => r.classList.toggle('on', r === row));
      ok.disabled = false;
    };
    const listEl = h('div', { class: 'pick-list', role: 'listbox' });
    (function walk(node, depth) {
      for (const c of node.children || []) {
        if (!isFolder(c)) continue;
        const row = h('button', {
          type: 'button',
          class: 'pick-row',
          role: 'option',
          disabled: !canAddInto(c) || isInside(c.id, moving),
          style: `--depth:${depth}`,
          dataset: { name: (c.title || '').toLowerCase() },
          onclick: () => pick(c.id, row),
          ondblclick: () => { pick(c.id, row); dlg.close('ok'); },
        }, ico('folder'), h('span', { text: c.title || 'Untitled' }));
        rows.push(row);
        listEl.append(row);
        walk(c, depth + 1);
      }
    })(state.root, 0);

    const filter = h('input', {
      type: 'search',
      placeholder: 'Filter folders',
      autocomplete: 'off',
      oninput: () => {
        const q = filter.value.trim().toLowerCase();
        rows.forEach((r) => { r.hidden = !!q && !r.dataset.name.includes(q); });
      },
    });
    const dlg = h('dialog', { class: 'dlg' },
      h('h2', { text: `Move ${plural(ids.length, 'item')} to…` }),
      filter,
      listEl,
      h('div', { class: 'dlg-actions' },
        h('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: () => dlg.close('cancel') }),
        ok)
    );
    document.body.append(dlg);
    dlg.addEventListener('close', () => {
      const result = dlg.returnValue === 'ok' ? chosen : null;
      dlg.remove();
      resolve(result);
    });
    dlg.showModal();
    filter.focus();
  });
}

let toastTimer;
function toast(msg, opts = {}) {
  const box = $('#toasts');
  box.replaceChildren();
  clearTimeout(toastTimer);
  const t = h('div', { class: 'toast', role: 'status' },
    h('span', { text: msg }),
    opts.action
      ? h('button', { class: 'link', type: 'button', text: opts.action, onclick: () => { t.remove(); opts.onAction(); } })
      : null,
    h('button', { class: 'x', type: 'button', 'aria-label': 'Dismiss', text: '×', onclick: () => t.remove() })
  );
  box.append(t);
  toastTimer = setTimeout(() => t.remove(), 10000);
}

/* =====================================================================
   Bulk "Add tags" (right-click on selected bookmarks)
   ===================================================================== */
function bulkTagDialog(ids) {
  const bms = ids.map(byId).filter((n) => n && !isFolder(n));
  if (!bms.length) return;
  const chosen = new Set();
  const ok = h('button', { class: 'btn primary', type: 'button', text: 'OK', disabled: true, onclick: () => dlg.close('ok') });

  const grid = h('div', { class: 'bulk-tags' });
  function draw() {
    grid.replaceChildren(...state.tags.map((t) =>
      h('button', {
        class: 'tag',
        type: 'button',
        style: tagStyle(t),
        'aria-pressed': String(chosen.has(t.id)),
        text: t.name,
        onclick: () => { chosen.has(t.id) ? chosen.delete(t.id) : chosen.add(t.id); draw(); },
      })));
    ok.disabled = chosen.size === 0;
  }

  const body = state.tags.length
    ? [h('p', { class: 'tm-hint', text: 'Choose at least one tag. It is added to every selected bookmark.' }), grid]
    : [h('div', { class: 'tm-empty' },
        h('p', { text: 'You haven’t created any tags yet.' }),
        h('button', { class: 'btn', type: 'button', text: 'Manage tags…', onclick: () => { dlg.close('cancel'); openTagManager(); } }))];

  const dlg = h('dialog', { class: 'dlg' },
    h('h2', { text: `Add tags to ${plural(bms.length, 'bookmark')}` }),
    body,
    h('div', { class: 'dlg-actions' },
      h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => dlg.close('cancel') }),
      ok));
  dlg.addEventListener('close', async () => {
    const result = dlg.returnValue === 'ok' ? [...chosen] : null;
    dlg.remove();
    if (!result || !result.length) return;
    for (const n of bms) {
      const arr = state.tagMap[n.id] || (state.tagMap[n.id] = []);
      for (const id of result) if (!arr.includes(id)) arr.push(id);
    }
    await saveTags();
    render();
    toast(`Added ${result.map((id) => tagById(id).name).join(', ')} to ${plural(bms.length, 'bookmark')}`);
  });
  document.body.append(dlg);
  if (state.tags.length) draw();
  dlg.showModal();
}

/* =====================================================================
   Export / Import of tags (buttons live in the tag manager dialog)
   ===================================================================== */
function bookmarkRecords() {
  return [...state.byId.values()]
    .filter((n) => n.url != null)
    .map((n) => ({ id: n.id, url: n.url, title: n.title, folderPath: folderPath(n.parentId), dateAdded: n.dateAdded }));
}

function downloadText(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function exportBackup() {
  const data = buildBackup({ bookmarks: bookmarkRecords(), tags: state.tags, tagMap: state.tagMap });
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  downloadText(JSON.stringify(data, null, 2), `superbookmarks-backup-${stamp}.json`);
  const tagged = data.bookmarks.filter((b) => b.tags.length).length;
  return `Exported ${plural(data.bookmarks.length, 'bookmark')} (${tagged} tagged) and ${plural(data.tags.length, 'tag')}.`;
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', () => resolve(input.files[0] || null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

// Shows what an import will do and resolves true if the user confirms.
function importPreview(plan) {
  return new Promise((resolve) => {
    const li = (...kids) => h('li', null, ...kids);
    const lines = [
      li(`The file has ${plural(plan.fileTagCount, 'tag')} and ${plural(plan.fileBookmarkCount, 'bookmark')}, ${plan.taggedInFile} of them tagged.`),
      li(`Found in this browser: ${plan.found} of ${plan.taggedInFile} tagged bookmarks.`,
        plan.notFound ? h('span', { class: 'muted', text: ` ${plural(plan.notFound, 'bookmark')} not found here, so they are skipped.` }) : null),
    ];
    if (plan.newTags.length) lines.push(li(`New tags to create: ${plan.newTags.map((t) => t.name).join(', ')}.`));
    if (plan.existingNames.length) lines.push(li(`Tags that already exist: ${plan.existingNames.join(', ')}.`));
    if (plan.skippedTags.length) lines.push(li(`Cannot be added, all 12 colors are in use: ${plan.skippedTags.join(', ')}.`));
    lines.push(li(plan.willAdd
      ? `Tags to put on bookmarks: ${plan.willAdd}` + (plan.alreadyThere ? ` (${plan.alreadyThere} already there).` : '.')
      : 'No tags to put on bookmarks' + (plan.alreadyThere ? `: all ${plan.alreadyThere} are already there.` : '.')));
    lines.push(li(h('span', { class: 'muted', text: 'No bookmarks are created, changed or deleted.' })));

    const ok = h('button', { class: 'btn primary', type: 'button', text: 'Import', disabled: plan.nothingToDo, onclick: () => dlg.close('ok') });
    const dlg = h('dialog', { class: 'dlg' },
      h('h2', { text: plan.nothingToDo ? 'Nothing to import' : 'Import tags' }),
      h('ul', { class: 'imp-list' }, lines),
      h('div', { class: 'dlg-actions' },
        h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => dlg.close('cancel') }),
        ok));
    dlg.addEventListener('close', () => { const r = dlg.returnValue === 'ok'; dlg.remove(); resolve(r); });
    document.body.append(dlg);
    dlg.showModal();
    (plan.nothingToDo ? $('button', dlg.querySelector('.dlg-actions')) : ok).focus();
  });
}

async function importBackup() {
  const file = await pickFile('.json,application/json');
  if (!file) return '';
  let data;
  try { data = JSON.parse(await file.text()); } catch (_) { return 'That file could not be read as a SuperBookmarks backup.'; }
  const problem = validateBackup(data);
  if (problem) return problem;
  const plan = planImport({ data, current: bookmarkRecords(), tags: state.tags, tagMap: state.tagMap, palette: PALETTE });
  if (!(await importPreview(plan))) return 'Import cancelled. Nothing was changed.';
  const r = applyPlan(plan, state, () => crypto.randomUUID());
  await saveTags();
  render();
  let msg = `Imported: ${plural(r.assignmentsAdded, 'tag')} put on ${plural(r.bookmarksTouched, 'bookmark')}`;
  if (r.tagsCreated) msg += `, ${plural(r.tagsCreated, 'new tag')} created`;
  msg += '.';
  if (plan.skippedTags.length) msg += ` Not added (no free color): ${plan.skippedTags.join(', ')}.`;
  return msg;
}

/* =====================================================================
   Tag manager (opened from the settings icon) - dialog lives in tagmanager.js
   ===================================================================== */
let tagManagerRefresh = null;

function openTagManager() {
  if (tagManagerRefresh) return Promise.resolve();
  return new Promise((resolve) => {
    const api = openTagManagerDialog({
      state,
      save: saveTags,
      changed: () => render(),
      onExport: exportBackup,
      onImport: importBackup,
      onTagDeleted: (id) => state.tagFilter.delete(id),
      onClose: () => { tagManagerRefresh = null; resolve(); },
    });
    tagManagerRefresh = api.refresh;
  });
}

/* =====================================================================
   Keyboard + init
   ===================================================================== */
function onKeyDown(e) {
  if ($('dialog[open]')) return;
  const el = document.activeElement;
  const typing = el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.type !== 'checkbox';

  if (e.key === 'Escape') {
    hideMenu();
    if (typing && el.id === 'search') {
      el.value = '';
      el.blur();
      applyGlobalSearch();
    } else if (!typing) clearSel();
    return;
  }
  if (typing) return;

  const mod = e.ctrlKey || e.metaKey;
  if (e.key === '/' && !mod) { e.preventDefault(); $('#search').focus(); return; }
  if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); state.selected = new Set(state.visible); syncSelectionUI(); return; }
  if (mod && e.key.toLowerCase() === 'z') { if (state.undo) { e.preventDefault(); runUndo(); } return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (state.selected.size) { e.preventDefault(); deleteNodes(orderedSel()); }
    return;
  }
  if (e.key === 'ArrowDown') { e.preventDefault(); moveCursor(1, e.shiftKey); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); moveCursor(-1, e.shiftKey); return; }
  if (e.key === 'Home') { e.preventDefault(); moveCursor(-1e9, e.shiftKey); return; }
  if (e.key === 'End') { e.preventDefault(); moveCursor(1e9, e.shiftKey); return; }
  if (e.key === 'Enter' && state.cursor) {
    const n = byId(state.cursor);
    if (n) openNode(n);
  }
}

function applyHash() {
  const m = location.hash.match(/^#folder=(.+)$/);
  if (!m) return;
  const id = decodeURIComponent(m[1]);
  const n = byId(id);
  if (n && isFolder(n)) setView({ type: 'folder', id });
}

async function init() {
  await loadTags();
  await load();
  pruneTagMap();
  if (localStorage.getItem('sb.expanded') == null) {
    state.expanded = new Set(state.root.children.map((c) => c.id));
    persistExpanded();
  }

  $('#search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyGlobalSearch, 120);
  });
  $('#btnDiscover').addEventListener('click', () => {
    const d = state.gDiscover;
    d.open = !d.open;
    if (!d.open) d.period = null;
    applyGlobalSearch();
  });

  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('mousedown', (e) => { if (menuEl && !menuEl.contains(e.target)) hideMenu(); });
  window.addEventListener('blur', hideMenu);
  window.addEventListener('resize', hideMenu);
  $('#listwrap').addEventListener('scroll', hideMenu);
  wireListBackground();
  $('#btnSettings').append(ico('gear', '', 18));
  $('#btnSettings').addEventListener('click', openTagManager);
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local' || !(changes['sb.tags'] || changes['sb.tagmap'])) return;
    const before = JSON.stringify([state.tags, state.tagMap]);
    await loadTags();
    if (JSON.stringify([state.tags, state.tagMap]) !== before) {
      state.tagFilter = new Set([...state.tagFilter].filter(tagById));
      render();
      if (tagManagerRefresh) tagManagerRefresh();
    }
  });
  window.addEventListener('hashchange', async () => { await load(); applyHash(); });

  const ev = chrome.bookmarks;
  [ev.onCreated, ev.onRemoved, ev.onChanged, ev.onMoved, ev.onChildrenReordered, ev.onImportEnded]
    .forEach((e) => e.addListener(scheduleRefresh));

  const m = location.hash.match(/^#folder=(.+)$/);
  if (m && byId(decodeURIComponent(m[1]))) state.view = { type: 'folder', id: decodeURIComponent(m[1]) };
  render();
}

init();
