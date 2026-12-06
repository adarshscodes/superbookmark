const MENU_ID = 'send-to-superbookmarks';

/* ---------- toolbar icon: open the manager ---------- */
chrome.action.onClicked.addListener(async () => {
  const base = chrome.runtime.getURL('manager.html');
  try {
    const [existing] = await chrome.tabs.query({ url: base + '*' });
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
      return;
    }
  } catch (_) {
    // fall through and open a new tab
  }
  await chrome.tabs.create({ url: base });
});

/* ---------- "Send to Super Bookmarks" ---------- */
// Chrome does not let extensions add items to the tab strip's own menu, so the item
// lives in the page right-click menu and the toolbar-icon menu. A shortcut also works.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Send to Super Bookmarks',
      contexts: ['all'],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_ID) sendSelectedTabs(tab);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'send-tabs') sendSelectedTabs(tab);
});

async function sendSelectedTabs(tab) {
  const windowId = tab && tab.windowId != null ? tab.windowId : (await chrome.windows.getLastFocused()).id;
  let tabs = await chrome.tabs.query({ highlighted: true, windowId });
  if (!tabs.length && tab) tabs = [tab];

  const own = chrome.runtime.getURL('');
  const items = tabs
    .filter((t) => t.url && !t.url.startsWith(own))
    .map((t) => ({ id: t.id, title: t.title || t.url, url: t.url }));

  const token = crypto.randomUUID();
  await chrome.storage.session.set({ ['pending:' + token]: { windowId, tabs: items } });
  await chrome.windows.create({
    url: chrome.runtime.getURL('send.html?t=' + token),
    type: 'popup',
    width: 560,
    height: 760,
    focused: true,
  });
}

// The send window closes itself right after saving and shows the result as a short badge.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'clear-badge') {
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' });
      chrome.action.setTitle({ title: 'Open SuperBookmarks' });
    }, 4000);
  }
});
