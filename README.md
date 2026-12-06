# SuperBookmarks

A fuller bookmark manager for Chrome. Click the toolbar icon and it opens in its own tab.

## Install (takes about a minute)

1. Unzip this folder somewhere permanent (Chrome loads the extension from it, so don't delete it afterwards).
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `SuperBookmarks` folder (the one containing `manifest.json`).
4. Click the puzzle-piece icon in the toolbar and pin **SuperBookmarks**.

## What you can do

| Task | How |
|---|---|
| Browse folders | Left sidebar. Click a folder to open it, use the arrow to expand it |
| Move things around | Drag bookmarks or folders onto a sidebar folder, onto a folder row, or between rows to reorder |
| Sort a folder | Open the folder and use **Sort**: **A to Z** (folders first, numbers sort naturally: 2 before 10) or **By Date** (folders first, then newest bookmark first). Both have Undo |
| Select several | Click one, **Shift+click** another to select everything between. **Ctrl/Cmd+click** adds or removes one. **Ctrl/Cmd+A** selects all |
| Move the selection | **Move to…** (pick a folder), or drag the selection onto a folder |
| Find duplicates | **Find duplicates**. Each set lists every copy with its full URL and its folder |
| Clean up duplicates | **Select extras** (keeps the oldest in each set), or **Keep oldest / Keep newest** per set, then **Delete** |
| Undo | **Undo** in the message after a delete or sort, or Ctrl/Cmd+Z |
| Search | Type in the search box, or press `/` |
| Edit, rename, copy URL | Right-click any item |
| Open several at once | Select bookmarks, right-click, **Open in tab group**: opens them all in new tabs and puts them in a new Chrome tab group named after their folder |
| Plan to read them later | Select bookmarks, right-click, **Send to Google Calendar – Create event for N items**: opens Google Calendar's new-event page with a 30-minute event on the upcoming Saturday at 10:00, and every link in the description so you can click them later. No sign-in is needed from the extension; Calendar asks you to sign in itself if you are not already |

Keyboard: arrows move the selection (Shift extends it), Enter opens, Delete removes, Esc clears.

## Tags

- **Create tags:** click the gear icon at the top right (next to the search box). Add, rename, recolor and delete tags there. Each tag gets its own color from the palette, so you can have up to 12 tags.
- **Tag a bookmark:** click **Add tag** on its row and pick a tag. A bookmark can have several tags. Click the **×** on a tag to remove it from that bookmark.
- **Filter by tag:** the tags appear to the right of **Add bookmark**. Click one to show only bookmarks with that tag in the current folder (and its sub-folders). Click more tags to show bookmarks with any of them. Click a selected tag again to switch it off.
- **Tag many at once:** select several bookmarks (Shift+click), right-click one of them and choose **Add tags to N bookmarks…**. Pick at least one tag, click **OK**, and every selected bookmark gets it. Folders in the selection are skipped.
- **Discover (the D icon):** click **D** next to a search box and four pills appear on its left: **Today**, **Yesterday**, **This week**, **This month**. Pick one (only one at a time) to see the bookmarks you added in that period, newest first. The D next to the top search looks across everything; the D next to "Search within folder" looks only inside the current folder. Click the pill again, or the D, to switch it off. *Today* = since midnight, *Yesterday* = the previous day, *This week* = since Monday, *This month* = since the 1st of the current month. Hover a pill to see the exact start date.
- **Search within folder:** the box to the left of **Find duplicates** searches only the folder you are in (including sub-folders). It matches names, URLs and tag names, and combines with the tag filter. A red **Clear** button appears on its left while a search term is entered, so you can see a filter is on. The top-right search box still searches everything.

- **Back up and restore tags:** open the gear icon and click **Export** to save your tags and the URLs they are on to a file (`superbookmarks-backup-<date>.json`). If you remove and re-add the extension, or move to another computer, open the gear, click **Import**, and pick the file. A summary shows what will happen; click **Import** to confirm. Tags are put back on the bookmarks that already exist in Chrome, matched by URL (if the same URL is in several folders, the copy in the same folder gets its own tags). Import never creates, changes or deletes bookmarks, and importing the same file twice changes nothing. URLs in the file that are no longer bookmarked are counted and skipped.

Tags are stored in the browser on this computer, so they do not sync between devices (use Export and Import to move them). Deleting a bookmark and pressing Undo brings its tags back.

## Send selected tabs to a folder

1. In Chrome, select several tabs: **Ctrl+click** (Cmd+click on Mac) individual tabs, or **Shift+click** to select a range.
2. Then do any one of these:
   - Right-click anywhere on the page content and choose **Send to Super Bookmarks**
   - Right-click the SuperBookmarks toolbar icon and choose **Send to Super Bookmarks**
   - Press **Alt+Shift+B** (change it at `chrome://extensions/shortcuts`)
3. A window asks **"Which folder should these bookmarks go to?"** with a dropdown of your folders. You can also create a new folder inside the one you pick, uncheck tabs you don't want, or use **Add all tabs in this window**.
4. **Tags (optional):** tick any tags to attach them to every bookmark you are saving, or click **+ New tag** to open the tag manager, create one, and it is selected for you.
5. Click **Save**. The window closes, the folder is sorted A–Z automatically, and pages already in that folder are skipped. The toolbar icon briefly shows a badge with how many bookmarks were saved (hover it to see how many were skipped).

Note: Chrome doesn't allow extensions to add items to the tab strip's own right-click menu, which is why the item lives on the page and the toolbar icon instead.

## What the list shows

Each bookmark row shows its name, a shortened URL (without `https://`, cut to the first 32 characters, full address on hover), its tags, **Add tag**, and the date it was added as **DD mmm YY**. The duplicates view keeps full URLs so you can compare copies.

**Add bookmark** also has a Tags section with **+ New tag**, so you can create and attach a tag while saving.

## How duplicates are decided

- **Exact**: the URL is identical.
- **Near**: the URL differs but opens the same page once these are ignored: `http` vs `https`, `www.`, a trailing `/`, a `#fragment`, tracking parameters (`utm_*`, `fbclid`, `gclid`, …) and parameter order.
- **Google Docs, Sheets, Slides, Forms and Drive files**: every tab, view mode or sheet of the same file counts as one document, so `…/edit?tab=t.0`, `…/edit#heading=h.abc` and `…/view` are grouped together.
- App routes such as `site.com/#/inbox` are *not* treated as fragments, so different routes stay separate.

## Permissions

- `bookmarks`: read and edit your bookmarks. Nothing leaves your computer.
- `favicon`: show site icons next to bookmarks.
- `tabs`: read the title and address of the tabs you choose to send.
- `tabGroups`: create the tab group for **Open in tab group**.
- `contextMenus`: add the "Send to Super Bookmarks" menu item.
- `storage`: pass the selected tabs to the folder window for a moment.
