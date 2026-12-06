'use strict';

/* Tag manager dialog + tag picker, shared by the manager page and the send window. */

function openTagManagerDialog(env) {
  const state = env.state;
  const tagById = (id) => state.tags.find((t) => t.id === id);
  const saveTags = () => env.save();
  const render = () => env.changed();
  const dlg = h('dialog', { class: 'dlg tagdlg' });
  const usedColors = (exceptId) => new Set(state.tags.filter((t) => t.id !== exceptId).map((t) => t.color));
  const firstFree = () => { const u = usedColors(); const p = PALETTE.find((c) => !u.has(c.hex)); return p ? p.hex : null; };
  const useCount = (id) => Object.values(state.tagMap).filter((a) => a.includes(id)).length;

  let newName = '';
  let newColor = firstFree();
  let editing = null;      // { id, name, color }
  let confirming = null;   // tag id
  let error = '';
  let errorWhere = '';
  let status = '';       // result of the last Export / Import

  async function runBackup(fn) {
    status = '';
    try { status = (await fn()) || ''; } catch (e) { status = e && e.message ? e.message : String(e); }
    draw();
  }

  function validate(name, exceptId) {
    if (!name) return 'Enter a name for the tag.';
    if (name.length > 24) return 'Use 24 characters or fewer.';
    if (state.tags.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase())) return 'A tag with this name already exists.';
    return '';
  }

  function swatches(selected, exceptId, onPick) {
    const used = usedColors(exceptId);
    return h('div', { class: 'swatches', role: 'group', 'aria-label': 'Tag color' },
      PALETTE.map((p) => {
        const taken = used.has(p.hex);
        return h('button', {
          type: 'button',
          class: 'swatch',
          style: `--c:${p.hex}`,
          disabled: taken,
          'aria-pressed': String(selected === p.hex),
          'aria-label': `${p.name} ${p.hex}${taken ? ' (already used)' : ''}`,
          title: taken ? `${p.name} (already used)` : p.name,
          onclick: () => onPick(p.hex),
        });
      }));
  }

  async function commit() {
    await saveTags();
    render();   // main view: toolbar pills + row pills
    draw();
  }

  async function addTag() {
    const name = newName.trim();
    error = validate(name, null);
    errorWhere = 'new';
    if (!error && !newColor) error = 'All 12 colors are in use. Delete a tag or change one first.';
    if (error) { draw('new'); return; }
    state.tags.push({ id: crypto.randomUUID(), name, color: newColor });
    newName = '';
    newColor = firstFree();
    error = '';
    await commit();
    $('.tm-new input', dlg)?.focus();
  }

  async function saveEdit() {
    const name = editing.name.trim();
    error = validate(name, editing.id);
    errorWhere = 'edit';
    if (error) { draw('edit'); return; }
    const t = tagById(editing.id);
    if (t) { t.name = name; t.color = editing.color; }
    editing = null;
    error = '';
    await commit();
  }

  async function deleteTag(id) {
    state.tags = state.tags.filter((t) => t.id !== id);
    for (const [bm, ids] of Object.entries(state.tagMap)) {
      const left = ids.filter((x) => x !== id);
      if (left.length) state.tagMap[bm] = left; else delete state.tagMap[bm];
    }
    if (env.onTagDeleted) env.onTagDeleted(id);
    confirming = null;
    if (!newColor || usedColors().has(newColor)) newColor = firstFree();
    await commit();
  }

  function draw(focus) {
    const free = PALETTE.length - state.tags.length;
    const nameInput = h('input', {
      type: 'text', value: newName, placeholder: 'New tag name', maxLength: 40, autocomplete: 'off',
      'aria-label': 'New tag name',
      oninput: () => { newName = nameInput.value; },
    });

    const list = state.tags.length
      ? state.tags.map((t) => {
          if (editing && editing.id === t.id) {
            const editInput = h('input', {
              type: 'text', value: editing.name, maxLength: 40, autocomplete: 'off', 'aria-label': 'Tag name',
              oninput: () => { editing.name = editInput.value; },
            });
            return h('div', { class: 'tm-edit' },
              h('form', { class: 'tm-add', onsubmit: (e) => { e.preventDefault(); saveEdit(); } },
                editInput,
                h('button', { class: 'btn primary', type: 'submit', text: 'Save' }),
                h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => { editing = null; error = ''; draw(); } })),
              swatches(editing.color, t.id, (hex) => { editing.color = hex; draw('edit'); }),
              errorWhere === 'edit' && error ? h('p', { class: 'tm-err', role: 'alert', text: error }) : null);
          }
          const n = useCount(t.id);
          if (confirming === t.id) {
            return h('div', { class: 'tm-row' },
              h('span', { class: 'tag', style: tagStyle(t), text: t.name }),
              h('span', { class: 'tm-meta', text: n ? `Remove from ${plural(n, 'bookmark')} and delete?` : 'Delete this tag?' }),
              h('button', { class: 'btn danger', type: 'button', text: 'Delete', onclick: () => deleteTag(t.id) }),
              h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: () => { confirming = null; draw(); } }));
          }
          return h('div', { class: 'tm-row' },
            h('span', { class: 'tag', style: tagStyle(t), text: t.name }),
            h('span', { class: 'tm-meta', text: n ? `Used on ${plural(n, 'bookmark')}` : 'Not used yet' }),
            h('button', {
              class: 'btn', type: 'button', text: 'Edit', 'aria-label': `Edit ${t.name}`,
              onclick: () => { editing = { id: t.id, name: t.name, color: t.color }; confirming = null; error = ''; draw('edit'); },
            }),
            h('button', {
              class: 'btn danger', type: 'button', text: 'Delete', 'aria-label': `Delete ${t.name}`,
              onclick: () => { confirming = t.id; editing = null; draw(); },
            }));
        })
      : h('div', { class: 'tm-empty', text: 'No tags yet. Add your first one above.' });

    dlg.replaceChildren(
      h('h2', { text: 'Manage tags' }),
      h('p', { class: 'tm-hint', text: `Every tag has its own color. ${free > 0 ? `${plural(free, 'color')} left.` : 'All 12 colors are in use.'}` }),
      h('div', { class: 'tm-new' },
        h('form', { class: 'tm-add', onsubmit: (e) => { e.preventDefault(); addTag(); } },
          nameInput,
          h('button', { class: 'btn primary', type: 'submit', disabled: !newColor, text: 'Add tag' })),
        swatches(newColor, null, (hex) => { newColor = hex; draw('new'); }),
        errorWhere === 'new' && error ? h('p', { class: 'tm-err', role: 'alert', text: error }) : h('p', { class: 'tm-err' })),
      h('div', { class: 'tm-list' }, list),
      env.onExport || env.onImport
        ? h('p', { class: 'tm-note', text: 'Export saves your tags and the URLs they are on to a file. Import puts tags back on the matching bookmarks in this browser.' })
        : null,
      h('p', { class: 'tm-status', role: 'status', text: status }),
      h('div', { class: 'dlg-actions tm-foot' },
        env.onExport ? h('button', { class: 'btn', type: 'button', text: 'Export', title: 'Save your tags and the URLs they are on to a file', onclick: () => runBackup(env.onExport) }) : null,
        env.onImport ? h('button', { class: 'btn', type: 'button', text: 'Import', title: 'Put tags from a backup file back on matching bookmarks', onclick: () => runBackup(env.onImport) }) : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', type: 'button', text: 'Done', onclick: () => dlg.close() }))
    );
    if (focus === 'new') nameInput.focus();
    if (focus === 'edit') { const i = $('.tm-edit input[type="text"]', dlg); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  }

  dlg.addEventListener('close', () => { dlg.remove(); if (env.onClose) env.onClose(); });
  document.body.append(dlg);
  draw();
  dlg.showModal();
  $('.tm-new input', dlg)?.focus();
  return { refresh: draw };
}

/* A row of tag pills to toggle, plus a "New tag" button that opens the tag manager.
   Tags created from it are selected automatically. env: { state, openManager() -> Promise } */
function createTagPicker(env) {
  const chosen = new Set();
  const el = h('div', { class: 'tagpick' });
  function draw() {
    for (const id of [...chosen]) if (!env.state.tags.some((t) => t.id === id)) chosen.delete(id);
    el.replaceChildren(
      ...(env.state.tags.length ? [] : [h('span', { class: 'tm-meta', text: 'No tags yet.' })]),
      ...env.state.tags.map((t) =>
        h('button', {
          class: 'tag',
          type: 'button',
          style: tagStyle(t),
          'aria-pressed': String(chosen.has(t.id)),
          text: t.name,
          onclick: () => { chosen.has(t.id) ? chosen.delete(t.id) : chosen.add(t.id); draw(); },
        })),
      h('button', {
        class: 'addtag',
        type: 'button',
        onclick: async () => {
          const before = new Set(env.state.tags.map((t) => t.id));
          await env.openManager();
          for (const t of env.state.tags) if (!before.has(t.id)) chosen.add(t.id);
          draw();
        },
      }, ico('plus', '', 10), h('span', { text: 'New tag' })));
  }
  draw();
  return { el, draw, selected: () => [...chosen] };
}

