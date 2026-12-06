'use strict';

/* "Send to Super Bookmarks" window. Helpers ($, h, ico, plural...) come from common.js,
   the tag dialog and picker from tagmanager.js. */

const token = new URLSearchParams(location.search).get('t');
const app = $('#app');
const LAST_KEY = 'sb.sendFolder';

let tabs = [];
let windowId = null;
let root = null;

// Same storage format as the manager page.
const tagState = { tags: [], tagMap: {} };
async function loadTagState() {
  const r = await chrome.storage.local.get(['sb.tags', 'sb.tagmap']);
  tagState.tags = r['sb.tags'] || [];
  tagState.tagMap = r['sb.tagmap'] || {};
}
const saveTagState = () => chrome.storage.local.set({ 'sb.tags': tagState.tags, 'sb.tagmap': tagState.tagMap });

// Opens the full tag manager on top of this window. Resolves when it is closed.
function openManager() {
  return new Promise(async (resolve) => {
    await loadTagState();   // pick up changes made on the manager page meanwhile
    openTagManagerDialog({
      state: tagState,
      save: saveTagState,
      changed: () => {},
      onClose: resolve,
    });
  });
}

function favicon(url) {
  const src = new URL(chrome.runtime.getURL('/_favicon/'));
  src.searchParams.set('pageUrl', url);
  src.searchParams.set('size', '32');
  const img = h('img', { width: 16, height: 16, alt: '', src: src.toString() });
  img.addEventListener('error', () => img.replaceWith(h('span')));
  return img;
}

const isFolder = (n) => n.url == null;
const locked = (n, byId) => {
  for (let x = n; x; x = byId.get(x.parentId)) if (x.unmodifiable) return true;
  return false;
};

async function closeWindow() {
  if (token) await chrome.storage.session.remove('pending:' + token);
  const w = await chrome.windows.getCurrent();
  chrome.windows.remove(w.id);
}

/* ---------- main form ---------- */
async function init() {
  const stored = token ? (await chrome.storage.session.get('pending:' + token))['pending:' + token] : null;
  if (!stored) {
    app.append(
      h('h1', { text: 'Nothing to send' }),
      h('p', { class: 'lede', text: 'This window has expired. Select your tabs and choose Send to Super Bookmarks again.' }),
      h('div', { class: 'send-foot' }, h('span', { class: 'spacer' }), h('button', { class: 'btn', text: 'Close', onclick: closeWindow }))
    );
    return;
  }
  windowId = stored.windowId;
  tabs = stored.tabs;
  [root] = await chrome.bookmarks.getTree();
  await loadTagState();
  renderForm();
}

function renderForm() {
  app.replaceChildren();

  // Folder dropdown (indented to mirror the folder tree)
  const byId = new Map();
  (function walk(n) { byId.set(n.id, n); (n.children || []).forEach(walk); })(root);
  const select = h('select', { id: 'folder', 'aria-label': 'Folder' });
  (function walk(node, depth) {
    for (const c of node.children || []) {
      if (!isFolder(c)) continue;
      select.append(h('option', {
        value: c.id,
        disabled: locked(c, byId),
        text: '\u00A0\u00A0\u00A0'.repeat(depth) + (c.title || 'Untitled'),
      }));
      walk(c, depth + 1);
    }
  })(root, 0);
  const last = localStorage.getItem(LAST_KEY);
  const fallback = [...select.options].find((o) => !o.disabled);
  select.value = last && byId.has(last) && ![...select.options].find((o) => o.value === last)?.disabled ? last : fallback.value;

  const newFolder = h('input', { type: 'text', id: 'newfolder', placeholder: 'Leave empty to use the folder above', autocomplete: 'off' });
  const picker = createTagPicker({ state: tagState, openManager });
  const sortCb = h('input', { type: 'checkbox', checked: true });
  const dupCb = h('input', { type: 'checkbox', checked: true });
  const closeCb = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'err', role: 'alert' });
  const listBox = h('div', { class: 'tab-list' });
  const lede = h('p', { class: 'lede' });
  const saveBtn = h('button', { class: 'btn primary', type: 'button', onclick: save });

  const rows = [];
  function renderList() {
    listBox.replaceChildren();
    rows.length = 0;
    if (!tabs.length) {
      listBox.append(h('div', { class: 'tab-empty', text: 'No tabs to send. Try “Add all tabs in this window”.' }));
    }
    for (const t of tabs) {
      const cb = h('input', { type: 'checkbox', checked: true, onchange: updateCount });
      rows.push({ tab: t, cb });
      listBox.append(
        h('label', { class: 'tab-row' }, cb, favicon(t.url),
          h('div', { style: 'min-width:0' },
            h('div', { class: 'title', text: t.title }),
            h('div', { class: 'sub url', title: shortUrl(t.url) !== t.url ? t.url : null, text: shortUrl(t.url) })))
      );
    }
    updateCount();
  }
  function updateCount() {
    const n = rows.filter((r) => r.cb.checked).length;
    lede.textContent = `${plural(tabs.length, 'tab')} selected. Uncheck any you don’t want.`;
    saveBtn.textContent = n ? `Save ${plural(n, 'bookmark')}` : 'Save bookmarks';
    saveBtn.disabled = n === 0;
  }

  async function addAll() {
    const own = chrome.runtime.getURL('');
    const all = await chrome.tabs.query({ windowId });
    tabs = all.filter((t) => t.url && !t.url.startsWith(own)).map((t) => ({ id: t.id, title: t.title || t.url, url: t.url }));
    renderList();
  }

  async function save() {
    err.textContent = '';
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      let parentId = select.value;
      const name = newFolder.value.trim();
      const chosen = rows.filter((r) => r.cb.checked).map((r) => r.tab);
      if (!chosen.length) return;

      if (name) {
        const made = await chrome.bookmarks.create({ parentId, title: name });
        parentId = made.id;
      }

      const existing = (await chrome.bookmarks.getChildren(parentId)).filter((c) => c.url);
      const seen = new Set(dupCb.checked ? existing.map((c) => normalizeUrl(c.url)) : []);
      const createdIds = [];
      let skipped = 0;
      for (const t of chosen) {
        const key = normalizeUrl(t.url);
        if (dupCb.checked && seen.has(key)) { skipped++; continue; }
        seen.add(key);
        const made = await chrome.bookmarks.create({ parentId, title: t.title || t.url, url: t.url });
        createdIds.push(made.id);
      }

      // Attach the chosen tags to every bookmark just created.
      const tagIds = picker.selected();
      if (tagIds.length && createdIds.length) {
        const latest = await chrome.storage.local.get(['sb.tags', 'sb.tagmap']);
        const live = new Set((latest['sb.tags'] || []).map((t) => t.id));
        const map = latest['sb.tagmap'] || {};
        for (const id of createdIds) map[id] = tagIds.filter((x) => live.has(x));
        await chrome.storage.local.set({ 'sb.tagmap': map });
      }

      if (sortCb.checked) await sortFolderById(parentId);
      if (closeCb.checked) {
        try { await chrome.tabs.remove(chosen.map((t) => t.id)); } catch (_) { /* tab may be gone */ }
      }
      localStorage.setItem(LAST_KEY, select.value);

      // Quiet confirmation on the toolbar icon, then the window closes.
      try {
        await chrome.action.setBadgeBackgroundColor({ color: '#3347D1' });
        await chrome.action.setBadgeText({ text: String(createdIds.length) });
        await chrome.action.setTitle({
          title: `SuperBookmarks: saved ${plural(createdIds.length, 'bookmark')}` + (skipped ? `, skipped ${skipped} already there` : ''),
        });
        await chrome.runtime.sendMessage({ type: 'clear-badge' }).catch(() => {});
      } catch (_) { /* badge is optional */ }
      await closeWindow();
    } catch (e) {
      err.textContent = e && e.message ? e.message : String(e);
      updateCount();
    }
  }

  app.append(
    h('div', null,
      h('h1', { text: 'Which folder should these bookmarks go to?' }),
      lede),
    listBox,
    h('div', { class: 'fieldset' },
      h('span', { text: 'Folder' }),
      select,
      h('label', { class: 'fieldset', style: 'margin-top:6px' },
        h('span', {}, 'New folder inside it ', h('span', { class: 'hint', text: '(optional)' })),
        newFolder)),
    h('div', { class: 'fieldset' },
      h('span', {}, 'Tags ', h('span', { class: 'hint', text: '(optional, applied to every bookmark saved)' })),
      picker.el),
    h('div', { class: 'checks' },
      h('label', { class: 'check' }, sortCb, h('span', { text: 'Sort the folder A–Z afterwards' })),
      h('label', { class: 'check' }, dupCb, h('span', { text: 'Skip pages that are already in that folder' })),
      h('label', { class: 'check' }, closeCb, h('span', { text: 'Close these tabs after saving' }))),
    err,
    h('div', { class: 'send-foot' },
      h('button', { class: 'linkbtn', type: 'button', text: 'Add all tabs in this window', onclick: addAll }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: closeWindow }),
      saveBtn)
  );
  renderList();
  select.focus();
}

init();
