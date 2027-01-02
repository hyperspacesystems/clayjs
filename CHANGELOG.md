# Changelog

## [Unreleased]

### Added
- `@panphora/clayjs/server/rooms` now exports `deckCodec`, so a host can run a live room for a presentation and announce `ordered-room:deck` in its extensions. Hosts that announce only `ordered-room` still accept workbooks only.
- `@panphora/clayjs/server/rooms` now exports `findRegion`, `spliceRegion`, `commitRegion` and `replaceRecord` to find a workbook or presentation in an HTML file and write a new one in its place.
- Pages that load `clay.menubar` and set `clay-mode-switch="live"` on `<html>` now switch between view mode and edit mode without reloading. Before, loading `clay.menubar` forced a reload when switching modes.
- `clay.menu.fileItems()` returns the page menu's current file actions (New, Duplicate, Previous, Earlier versions, and Download copy, where offered by the page and host) as `{ id, label, disabled, run }` items with a separator so an app such as Sheet can include them in its own File menu.
- The File menu in Sheet now includes New workbook, Duplicate workbook, earlier workbooks, and download options. Before, these stood only in the Settings menu behind the gear icon, where they remain available too.
- On hosts that support it, visitors to a page made with Claude can add entries without an account in the sections the owner opens, and edit or remove only their own entries. Hosts read and write these entries with `@panphora/clayjs/server/kept`.
- Use Send to Agent (`clay.use("agent")`) from forms you open inside the hyperclay.com dashboard frame too. Before, it worked only at your own address and in Hyperclay Desktop.
- Dark pages now get shared link preview images in their own dark colors.

### Changed
- `clay.menubar` now shows `Mod+S` shortcuts as `⌘S` on a Mac and `Ctrl+S` elsewhere, instead of showing `Mod+S` as written. Shortcuts written as `⌘S` still appear unchanged.
- `submit` on `clay.liveRoom` now throws right away when the codec rejects an edit. Before, the host rejected that edit permanently, and every later edit waited behind it unsaved with no error message.
- A page on a host that cannot save changes (with no live room and no file contract) now reports that right away instead of saying it is connecting for 10 seconds.
- Free HTML file apps tried on their websites now keep a visitor's work from the start of each of the last eight visits in the browser, under Earlier versions in Settings and in Sheet's File menu. Before, this list was called Earlier drafts and held a draft only when the changes of two open tabs could not be merged.
- In the list of a visitor's files, Remove now asks for confirmation, and Duplicate names the new file "{name} copy". Before, Remove deleted the file right away and copies had the same name as the original.
- Sheet on its website now says "Saved in this browser" in its status line. Before, the status line did not say where the work is saved.

### Fixed
- ClayJS now finds the workbook in pages whose HTML was written by hand with an unclosed tag, two attributes with no space between them or an SVG with an empty `<title/>`. Before, people could not edit those pages together.
- On a page with its own colors, the row behind a Sheet's tools, the line above a phone's edit bar and the mark that shows where a dragged tab lands now use the page's colors. Before, they kept the colors ClayJS uses by itself.
- ClayJS no longer changes the page's `<body>` while `clay.confirm()`, `clay.ask()`, `clay.tell()`, `clay.modal`, or the picture crop dialog (`clay.quickcrop`) is open. Before, it wrote `overflow: hidden` on `<body>` so the page behind did not scroll. Saving at that moment wrote that style into the file, and Undo could bring it back after the dialog closed so the page stopped scrolling.
- Pressing outside a menu opened over `clay.confirm()`, `clay.ask()`, or `clay.modal` now closes only the menu. Before, it closed the dialog underneath too and lost anything typed in it.
- Pressing Escape or outside the ClayJS page menu (the round logo button) while it is open over `clay.ask()` or another dialog now closes only the menu. Before, it closed the dialog underneath too and lost anything typed in it. In Safari, Escape now also closes the page menu right after pressing its button, where it did nothing before.
- Pressing Escape while a menu or another dialog is open over the picture crop dialog (`clay.quickcrop`) or the `people` plugin's name dialog now closes only what is on top. Before, it closed the dialog underneath too.
- Disabled rows in ClayJS menus, including the menu bar, app menus, and right-click menus, are now gray. Before, they looked the same as other rows.
- Danger rows such as Delete in ClayJS menus are now red, and use the theme's danger color on themed pages. Before, they had the same color as other rows.
- Color swatches in ClayJS menus now show their color on pages with custom colors. Before, every square was drawn as an empty button.
- Color swatches in ClayJS menus now mark the square of the color in use even when the page gives it as `rgb(194, 65, 12)`, the format browsers return from an element's style. Before, only a hex color was marked.
- On phones, squares for choosing a color or the size of a new table in ClayJS menus now stretch to fit the screen width, from 20 to 34 pixels wide. Before, they were 20 pixels wide.
- File > Print in Sheet now opens the print dialog in Safari when the page has a live connection to its host. Before, that open connection kept the page loading, so Safari never ran `window.print()`.
- Dividers, checkmarks, and submenu arrows in ClayJS menus now use the theme's colors on themed pages. Before, they kept ClayJS's default colors and could not be seen on some dark pages.
- Status and error banners above a Sheet (such as "Not saved") now use the theme's background, border, and text colors on themed pages. Before, the banner stayed light on dark pages and its "Dismiss" button could not be read.
- Pressing Cmd+Z or Ctrl+Z while `clay.confirm()`, `clay.ask()`, or `clay.modal` is open now applies only to text typed in the dialog. Before, it undid the last change on the page behind the dialog.
- Uploads now reset their timeout as data transfers, so large files finish on slow connections. Before, an upload stopped with an error after a fixed time limit even while data was still sending.
- Opening a ClayJS menu from one of the page's own buttons no longer sets `aria-expanded` on that button. Before, saving while the menu was open kept `aria-expanded` in the HTML file.
- In a shared HTML file such as a Sheet workbook, changing part of the page outside the workbook (like the page title) now syncs the latest file version before saving and keeps other people's changes. Before, coworkers' saves moved the file ahead without the page knowing, so the change did not save and the notice that the page had changed elsewhere stayed on screen.
- Pages with live sync now save again on their own after a save is refused and live sync brings in two or more newer versions from another tab or person at once. Before, the notice that the page had changed elsewhere stayed on screen and nothing saved until the page was reloaded.
- When two people edit the same cell in a shared workbook at nearly the same time and the second person presses Undo, the cell now returns to the first person's value. Before, it went back to the value from before both edits, so the first person's value was lost.
- Each workbook opened from the ClayJS menu's saved HTML files in the browser while trying Sheet on its website now starts with nothing to undo. Before, Undo kept the steps from the previous workbook and put its content into the new one.
- In the ClayJS menu's list of HTML files saved in the browser while trying an app on its website, the starting example now appears once when opened without changes. Before, opening it and changing nothing listed it twice.
- Pressing Enter in Sheet's find line to finish a word in Japanese or Chinese input now only finishes the word. Before, it also jumped to the next match.
- When a menu in Sheet fails to load, such as when the connection drops, Sheet now shows a message and opens it on the next press. Before, nothing happened.
- When another program or an AI agent writes a Sheet workbook's HTML file on the host, an open tab where nobody is typing now shows the new values right away. Before, when the host closed the live room after that write, a tab where someone had typed earlier kept the old values on screen until they typed again or reloaded.
- When a Sheet workbook's `sheet-commit` JSON script (the record of edits in the HTML file) is missing fields such as `lineage` or `epoch`, for example because a script or an AI agent wrote it by hand, ClayJS now treats the file as having no commit record yet so people can edit it as usual. Before, the workbook opened and let people type, but nothing anybody typed was ever saved and no message said so.
- When the first edit in a Sheet workbook asks the host to open a live room and the host refuses (for example, because the HTML file is too large), the save status now shows an error after the second refusal and ClayJS keeps trying. Before, the status kept saying that it was saving.
- Shared link preview images now keep letters whole at the end of a line. Before, letters at the edge of a line could be cut off.
- A very long word in a shared link preview title now shrinks until it fits. Before, it ran past the edge of the image.
- Shared link preview images now use the page's own accent color. Before, they often used the default accent color.
- The message shown when Send is turned off for a folder no longer names hyperclay.com, so it fits own servers too. Before, it always named hyperclay.com.

## [1.38.0] - 2026-12-31

### Added
- Get one HTML file up to 7.5 MB with the photos, fonts, style sheets, and scripts the page shows, ready to open without internet. "Download a copy" in the ClayJS menu reads files with the downloader's rights and shrinks large photos or offers a full-size zip.
- Downloaded HTML files now include ClayJS, SapJS, and every plugin the page can load, so the page works without internet when opened from disk. Hyperclay Desktop uses its own ClayJS in place of the one in the file, and a page that names a different version than the site has keeps loading ClayJS from the web.
- Read and restore packed `data:` addresses (`data:<type>;from=<encoded>;base64,...`, plus `;of=<first 16 of the SHA-256>` when bytes changed) with `@panphora/clayjs/server/pack`: `packedIn(html)` lists `type`, `from`, `of`, `dataStart`, and `end`, and `unpack(html, backFor)` restores each address that `backFor` returns or leaves the file in the page on `null`.
- `<div apps>`: a creator's apps on sale on a page of her own domain, each with its picture, name, price and a link to try it, and a form that mails somebody who bought one the links to their copies. Load it with `?plugins=apps`.
- Pages opened from disk in a folder with `site.json` now store changes to shared values in that browser, and other pages in the folder show them when they open or when you return to an open tab. ClayJS looks for `site.json` in the page's folder and up to three folders above it, and writes nothing to the HTML files or `site.json`. A page file whose own value changed on disk after the edit keeps it, and an emptied list stays on the page where you emptied it.
- The `live-cursors` plugin shows each editor's mouse to teammates on an HTML file as a colored arrow and name tag tied to the element under it. Teammates can hide cursors for themselves, `clay="no-cursors"` skips an element, and nothing reaches undo or the saved file. Load it with `?plugins=live-cursors`.
- Give a page a desktop-style menu bar (File, Edit, View) with `?plugins=menubar` and `clay.menubar.set(menus)`, in `<div clay-menubar-slot></div>` or at the top by default. `editOnly` hides menus or items from readers, `clay-menubar-slot="edit"` hides the whole bar, and nothing is saved in the HTML file. The page's code handles keyboard shortcuts; the bar only shows them.
- New HTML file apps that ClayJS gives you now use `.hyperclay` instead of `.htmlclay` as their file ending. ClayJS reads `.html`, `.htm`, `.htmlclay` and `.hyperclay` names as pages. Hyperclay Desktop 2.5.0 and newer opens `.hyperclay` files and still opens `.htmlclay`, while HTML Clay 2.4.0 and older does not open `.hyperclay`.
- For a page with full access in Hyperclay Desktop, `clay.use("full-access")` now provides `readText`, `readBytes`, `writeText`, `writeBytes`, `list`, `stat`, `mkdir` and `remove` in a browser tab too, each taking an absolute path. Before, only app windows had them and a tab could only run commands. On an older desktop app, each one rejects with the code `unavailable`.
- `running()` on `clay.use("full-access")` now works in an app window too: it lists the commands this window started that are still running, each with its command line, process id, newest output, `stop()` and `wait()`. Before, only tabs had it.

### Changed
- On a page opened from disk, the "Stored in browser only, not in the file" card now shows "Download with changes" right away instead of only after you press "Get Hyperclay Desktop". The button downloads a new HTML file with all changes in it and leaves the opened file as it was.
- A page opened from disk now leaves out the photos and scripts already in the HTML file when it stores changes in the browser. Pages of several megabytes no longer fill the browser's storage.
- Another person's caret in the block editor now matches the color of their face in the corner. Before, the two colors could differ.
- The HTML Clay desktop app is now called Hyperclay Desktop, so ClayJS notices and buttons use the new name, including "Get Hyperclay Desktop" in place of "Get HTML Clay".
- After Cmd+S or Ctrl+S, the page now says "Saved" once the host confirms the save, including when there was nothing new to save. Before, a page with neither the `indicator` plugin nor `clay-ui.js` said nothing when a save worked. On a page opened from disk it says "Saved in your browser" because the HTML file itself did not change, and `clay.saveFeedback = "own"` turns it off for pages that show their own.

### Fixed
- A page opened from disk now stores changes when you leave it as well as 2 to 5 seconds after an edit, so text typed right before clicking a link is kept. When the browser has no room for the changes, it asks before you leave.
- When a save finds that another page changed a shared value in `site.json`, such as the site's name or menu, the page shows the newer value and ClayJS saves the page automatically. ClayJS skipped that automatic save because the page counted as unchanged, so typing the older value back did not save.
- Clicks on the name on the outline around a block another person is editing now reach the page underneath instead of stopping on the name.
- "Duplicate" in the ClayJS menu on a page with `autosave` now saves the page first, so what you typed in the last moment is no longer missing when the host copies the saved file. When the browser blocks the new tab, the copy now opens in the same tab.
- When another page takes the place of the open page and you download what you typed, words the host had not confirmed yet are now in the download too.
- When a visitor brings back an earlier draft with Switch, the page now gets the `clay:drafts-restored` event, so a page that draws its own parts can draw them again.
- When a page opened from disk shares values through `site.json` and the browser's storage has no room for a new value, the other pages now keep the previous value. Before, the value was removed from all of them.
- Downloading a page as a zip no longer fails when one of its pictures of 100 KB or more has a percent sign in its name, such as "50% off.jpg".
- Escape in the menu bar goes back to the menu that was open.
- The "Hide intro" button stays clear of the settings menu.
- In the apps plugin, app pictures stay inside their frame.
- On an older desktop app, asking an app window for its running commands says plainly that the app cannot list them.
- When an upgrade finds two values that changed rows, the message names both values.

## [1.37.0] - 2026-12-27

### Added
- `clay.newDocument.replace(change)` runs `change`, which puts another document in the page, and answers `{ result, kept }`. On a visitor's page with `visitor-menu` and a `clay-new-document` tag, what the page held is first kept under Previous [items] in Settings. When the browser has no room for that, `change` does not run and `result` is false. A `change` that answers false or throws leaves Previous [items] as they were.
- `visitor-intro-own="Comes with your list inside"` on an element of the intro shows those words once this browser holds work by the visitor.
- Duplicate [item] in a visitor's Settings says where the copy went.
- In the Block editor, type "/form" or pick Form in the insert menu to add a Form block that starts as a Contact form or Booking request, with an editable title, button, thank you message, and fields (label, Text, Email, Date or Long text, required, and order). Visitor submissions go to the owner by email through the `message` plugin, which loads on its own on that page, and an older ClayJS keeps the form in the HTML file without editing it.
- Each part of the Sheet interface is now its own plugin: `sheet-menus`, `sheet-toolbar`, `sheet-formula-bar`, `sheet-tabs`, and `sheet-status`. `sheet` still loads all of them, and a page can leave one out with `exclude=sheet-toolbar`, for example.

### Changed
- The "SEO settings…" menu item is now called "SEO and social sharing…".
- Pressing Cmd+J or Ctrl+J in edit mode with nothing selected now opens AI editing for the whole page. Before, the shortcut did nothing.
- An imported CSV now shows each cell as written in the file, with matching number and date formats, and keeps apostrophes at the start of a value. A column where some dates cannot be read stays as text.

### Fixed
- A visitor's page waits up to 10 seconds for the browser's database instead of 2. A slow phone that needed longer could not save a Sheet or Block editor page until the page was loaded again.
- On a visitor's page with a sheet, changes made while the browser's database is still opening stay in the browser when it does not open, and come back at the next load. Before, they were removed.
- A visitor's first draft counts as not saved, and the page offers a download, when `localStorage` has no room to note that the draft exists. Before, the page said it was saved, and the next load showed the served page over it.
- New [item], Switch and Restore in a visitor's Settings change nothing when the browser has no room left to keep the current one, and say so. Before, the current one was lost.
- In Safari and Mac apps built on WebKit, the browser can end and restart the process that runs the shared live-sync background worker while tabs stay open. Open tabs now subscribe again by themselves and fetch the changes they missed, instead of receiving no more changes until a reload and having their next save refused because the file was newer.
- When someone adds `?editmode=true` to the address of a page they may not save, the page returns to view mode as soon as the host reports they cannot save.
- In the Block editor, a heading's formatting bar now sits below the heading instead of covering it, and the formatting bar moves below the text when there is no room above.
- In the Block editor on a phone, the toolbar now stays inside the screen.

## [1.36.0] - 2026-12-25

### Added
- Warn in the browser console about two seconds after a page is ready in edit mode when an element has `editmode:onclick` without `inert-onclick`, or an unknown `editmode:` or `viewmode:` attribute. Each bad attribute is named once with the markup to write instead.
- Run pages made with Claude on a host with `artifact.js`, which answers `claude.use("db")`, `claude.use("user")`, `claude.use("downloads")`, and `window.storage` so what people add is shared and kept in the HTML file.
- Run pages made with Claude that ask questions from inside the page with `artifact.js`, which answers `claude.use("sample")` and `window.claude.complete` in apps installed in HTML Clay using the AI chosen in Settings, and returns `null` in browser tabs and on the web.
- Carry live JSON data into every new version of an HTML file with `clay="live kept"`: hosts put the tag back when a new file omits it, keep omitted entries, and preserve stored values on conflicts.
- Keep private elements out of copies and browser downloads of an HTML file with `clay="no-copy-unless:owner"`, unless the host makes the copy for the page's owner.
- Carry stored `live kept` data into a new version of an HTML file with `keepStores` from `@panphora/clayjs/server/checkpoint`, and strip that data with `pageOnly` to check whether two versions are the same page.
- Inspect and prepare claude.ai pages with `@panphora/clayjs/server/artifact`: `artifactIn` detects whether an HTML file was made for claude.ai and lists its calls, and `addArtifactLines` inserts the data and script lines.
- A sheet's menu bar can sit in a slot the page provides with `clay-menubar-slot`.
- Links that a formula builds, such as `=HYPERLINK(...)`, can be opened from the link chip or Insert link.

### Changed
- On a page with `autosave`, when an incoming edit replaces typed words, the page as it was is kept as a version where the host keeps versions.
- After a refused save, Accept theirs first keeps this tab's page as a version where the host keeps versions, and then reloads the page.
- When somebody moves the open page to the Trash, a save says so, and Keep mine brings the page back with this tab's words where the host supports it. When the tab may hold a different page than the one in the Trash at that address, the host refuses and writes nothing.
- When somebody is signed out while a page is open, saving says so and shows a Sign in button that opens the sign-in page in a new tab.
- On a host that takes no visitors, the `comments` and `newsletter` plugins say so in a note that only people who can edit see. Under a signup form on a private page, a note tells editors to make the page public first.
- When a filter hides rows in a sheet, copy, cut, paste, fill, clear, delete rows, formatting, borders and checkboxes act only on the rows in sight.
- Copy, fill and paint format keep every style a cell can hold.
- Replace changes the text a number shows and leaves a number that is shown rounded.
- Excel downloads carry array formulas, fonts, alignment, rotation, hidden rows and columns, dropdowns and color rules, and a notice names what Excel cannot hold.
- Excel imports keep `SUMPRODUCT` conditions, skipped arguments and 20 more functions as formulas.
- Notices for Replace, Sort and the Excel download are clearer.
- On a page with manual save, typing shows "Not saved yet" with a Save button.

### Fixed
- When somebody's edit link is turned off, or they are removed or made a viewer while the page is open, the page says "Can't save here" instead of taking their typing without a word.
- A tab whose host answered with an error page while it restarted gets its live connection back by itself, instead of staying disconnected until a reload.
- A form sent with the `message` plugin shows its thank-you, or why it could not be sent, on a page that loads no `clay-ui.js`. Before, the page said nothing either way. Failed likes, public comment moderation and image uploads in `editable="blocks"` also say so there.
- Open and save live data on HTML files holding pictures of several megabytes without using hundreds of megabytes of memory.
- On a phone, the line that says a page opens in view mode has a "Switch to edit" button instead of naming keys a phone does not have.
- A name with a bracket in it, such as "Priya (a friend of Jo)", gets the initials PA instead of "P(".
- When you make an edit link for a page that is open in another tab, that tab moves to the page's new address by itself, instead of taking your typing without saving it.
- When somebody loses the page they are typing in (they were taken out of a team, or a share or an edit link ended), their words stay on the screen beside "You can no longer edit this page. Download a copy to keep your changes." and a Download button. Before, the tab could load a "not found" page over them.
- When another person's or an AI's edit replaces a paragraph somebody is typing in, Revert to mine puts the whole paragraph back with its links and bold words instead of only a part, while checkboxes, buttons and pictures in the same row stay as they are. When the text cannot go back by itself, the list shows all of it with a Copy button.
- A page that loses its network before the first keystroke shows "Offline, will retry". Before, it showed nothing.
- Closing a tab while typing keeps the words in the browser up to about half a second before the tab closed. Before, the last few seconds could be lost.
- When the browser's storage does not open the first time, the page tries again and keeps what was typed since. Before, nothing more was kept locally until a reload.
- Revert to mine appears only when it is certain where the words belong, and when somebody went on typing in the new text, the list shows both whole texts, each with a Copy button. Before, words typed after the other edit could be dropped or land in a wrong place.
- In the Block editor, when two people type at the same place, each person's letters stay together instead of mixing. An edit by an AI no longer moves the cursor into the middle of its sentence, and typing over a selected word no longer deletes what another person typed right behind it.
- The list of replaced edits uses the colours of the page, so it can be read on a dark page. It no longer counts a clock time that a script on the page wrote.
- A message starts below the floating menu when both are in the same corner. Before, the menu covered its Dismiss button.
- A Block editor page's "Unsaved changes" notice clears once it has caught up with its room.
- A page open for reading stays up to date as others save.
- A page reloads when older entries are put in the place of what its tab holds.
- The notice that data stays in this browser now shows in Chrome too.
- A hidden tab releases its stream after five seconds, so it no longer uses up the browser's connections.
- A stream that dies without a message opens again.
- A badly nested page no longer stops the host, and stored data always lands where the page can read it.
- A page written to be slow is read at once.
- Data too large or too deep to join stays as it is stored.
- A page whose board has no cards yet can be read.
- Sorting a range or from the filter panel leaves hidden rows where they are, and undo puts every row back.
- Merging across rows a filter hides is refused with a message.
- Formatting a filtered selection is one write, so a long list no longer freezes.
- A paste that would split a merged cell writes nothing and says so.
- Merged cells pasted from another app keep their places.
- A web table with merged headings pastes each value beside its color.
- Checkboxes leave rows a filter hides alone.
- Replacing a mark alone, such as a comma, leaves the marks a number is shown with.
- Replace all keeps a number a number, or leaves it alone and counts it.
- Replace and Insert link work in every region.
- Insert link leaves a link that a formula builds alone.
- Color rules read values such as `$1,000`, `30%` and dates.
- Dates an array formula fills stay dates in the Excel file, and text too long for Excel is saved as its value.
- An Excel download closes an open range such as `A2:A` so Excel can read it.
- Sorting from the filter panel or a range refuses to pull a merged cell apart.
- Google formulas past the last row add the row, and labels pasted from Google run over empty cells again.
- A fill goes on from the rows in sight, with a frozen row always in sight.
- A sheet edit made before its live room code has loaded reaches the room instead of being replaced.
- A sheet's undo and redo reach edits made before the page joined its shared room, one step at a time.
- The File menu stays open with its imports and downloads while a cell is open, and saves that cell first.
- An empty delete does nothing.
- Pasting 1,600 lines into a filtered sheet takes 0.6 seconds instead of over a minute, and undoing bold on 800 filtered rows takes 0.5 seconds instead of 89 seconds.

## [1.35.0] - 2026-12-20

### Changed
- In the Block editor, oversized edits and full pages report in the save chip instead of separate toasts: "Change too large to save" (with Reload and Download copy) and "Page is full, can't save changes" (with Download copy).

### Fixed
- In the Block editor, when you type in a paragraph (including an empty or cleared paragraph) while someone else drags that paragraph somewhere else on the page, your typing follows the paragraph to its new place. Pressing Undo still takes out your typing (and Redo puts it back) without duplicating or stranding words, including when another person drops a paragraph right beside it or undoes their move.
- In Sheet, edits made in the first seconds before a host answers whether it runs a live room (up to 10 seconds on hosts without rooms) go onto the sheet's own Undo list instead of being dropped when no room exists, so those early edits can be undone.

## [1.34.0] - 2026-12-19

### Added
- `editable="blocks"` edits a finished page in place one block at a time: clicking a block mounts an inline editor, Enter, Backspace, Delete and arrow keys make, join and move between blocks (keeping the caret's horizontal column into a block past the window's edge), and Escape selects a block's card or row.
- In `editable="blocks"`, keys, the clipboard, the grip menu and drag duplicate, copy, paste, reorder and delete units whole, keeping `<div>` blocks, card links, unique SVG ids on copies and Outlook comments around email buttons intact.
- In `editable="blocks"`, clicking an image opens a popover to replace and crop it to its old shape, edit its description or set a link, and dropping or pasting an image file replaces an image or inserts a new one (refusing HEIC, and saying what to do next when a crop fails).
- In `editable="blocks"`, pasting paragraphs from a web page, Google Docs or a spreadsheet keeps links, bold, italics and words as separate blocks, and phones get a bar above the keyboard with Undo and block actions.
- Sheet gets a new toolbar and a menu bar, coworkers' cursors, multi-range selection with Cmd+click, column autocomplete, a growing cell editor, date and link shortcuts, find options, and printing the current tab trimmed to its data.
- Sheet adds a Region setting, array formulas on screen, Custom formula in conditional formatting, hidden rows and columns, row and column moves, tab colors, hidden tabs, tab drag reordering and Alt+Up and Alt+Down tab shortcuts.
- Sheet adds paint format (which stays on), custom colors with a Recent row, border color and weight, font family, font size, vertical alignment, text rotation, and chart axis titles, data labels, legend placement and series colors.
- `@panphora/clayjs/server/rooms` exports `articleEditedByHand`, `catchUpFile`, `catchUpPage`, `outsideClient` and `foldFile`, so a host can tell hand edits to `<article>` from editor writes, fold outside edits into the stored page history and receive the saved file serialized the way a tab saves it, and fold a long page history into one update while no tab has the page open.
- A Block editor page that cannot be saved offers an editable browser copy, keeps the no-host card out of the save chip's corner, offers the copy again if its editor could not load, and shows save problems only in the save chip.
- A shared sheet's save chip says "Cannot save, site storage full" or "Cannot save, file too large" when the host sends the room an `unsaved` notice (`{ to: '*', k: 'unsaved', code: 'quota' | 'too-large' }`), until the next save lands. `room.status.refused` holds the code.
- Server rooms take `createRooms({ newGeneration })` to name each block editor page generation, `renderCheckpoint` and `readBack` take a `balanceFragment` parser, and `@panphora/clayjs/server/rooms` exports `buildCandidate`.
- `writeYValue(value, { expectedRevision, blocks })` writes a whole Block editor page as an ordered list of blocks: a listed id keeps its block, a block with no id is new, and a block left out is removed. Typing in blocks the write leaves alone merges in; typing in a block it moves at the same moment is kept as a recoverable change.
- `ephemeral:children` keeps an element's child nodes in this tab: the element saves, syncs and moves with its record, and the file always holds it empty. Drawing inside it is never saved, synced, undone or counted as a change.
- A page opened straight from disk (`file://`) can be edited: edit mode, the demo and derive plugins work there, and the no-host notice explains how to keep changes.
- Bundles sapjs with saving at rest: `effect=` runs on the saved copy with rest values, every clock saves as null, and `now('day')`, `me()` and `people()` are new sources.
- A page whose `<head>` carries `<meta name="color-scheme" content="light dark">` follows the computer and gets an Appearance choice row (Light, Dark or System) in the page menu (`menu` and `visitor-menu`), saved as `data-theme` on `<html>`. Every colour in the Block editor's `light-1` theme is a `light-dark()` pair; pages without the tag show no Appearance row.
- A page's own button can open the ClayJS menu (`menu` or `visitor-menu`) with `clay.menu.attach(button, { below })`.
- Menu items can draw a track of radio options that keeps the menu open on pick, with `choice: { value, options, choose }` in `clay.menu.addItem`.
- `npm run watch -- --outdir <folder>` rebuilds ClayJS into a folder on every change under `src/` and keeps the earlier files, so an open page keeps loading the files it booted with. Each file's record in `m/manifest.json` carries `code` (a hash of its code) and, for the Block editor's own chunks, `own`.
- A watch build's new Block editor code runs in an open tab without a reload. An editing tab saves and opens the new code's editor in place of the old one, with the caret, the scroll and the undo history where they were; the page stays in its room, other people keep seeing the caret, and the editor stays on screen in between. A reading tab draws the article again with the new reader. The swap waits while an upload, an AI proposal, a dialog or a text field beside the editor is in use, and a tab keeps the code it runs when the new code cannot start. `clay.blockeditor` stays the same object and answers for the code that runs now. A host that serves ClayJS's source files instead of a build can swap it the same way with `scripts/source-swap.mjs`, as the starter-templates dev server does.

### Changed
- Open Block editor tabs apply an outside edit in place, keep overwritten typing as a version, and let you put back or keep earlier typing inline without opening the Recover work panel.
- Sheet uses one undo list for the workbook, records cut and paste as one move, keeps typing when a coworker saves the cell, commits an open cell on quit and mode switch, starts new tabs at 120 rows by 26 columns, carries tab looks, the region and hidden rows and columns in rooms and file mode, and follows the page's look and Light or Dark setting live on all sheet surfaces.
- The `sortable` plugin fetches SortableJS only when a page has a sortable list, rather than on every entry into Edit, so `editable="blocks"` pages do not download it.
- The analytics regional exclusion no longer covers Great Britain time zones, so UK visits are counted.
- The Block editor's toolbar gear opens the page menu, and the Block editor's menus sit 8 px below the toolbar with the toolbar's border.
- The menu's Theme row (`clay.look`) shows a choice track when a page has 2 to 4 looks, and keeps the Theme: stepper for 5 or more.
- Appearance, Theme and a Block editor's checklist switches sit together in one menu section below Download a copy and Version history… (and below Make your own copy in `visitor-menu`).
- A server checkpoint now renders a page whose only live stores are plain `clay="live"` stores (no block editor), without a DOM, so hosts that call `renderCheckpoint` for every dirty room start saving those pages too.
- Live sync compares a changed ClayJS file with the build an open tab booted: a change to code the page never loads shows nothing, and a change to code it runs still shows the reload notice.

### Fixed
- In Sheet, column letters, row numbers, the selection and other marks on frozen rows and columns stay put while scrolling.
- In Sheet, Name box jumps keep typed keys and grow the tab when needed, Enter on the last row is one undo step, a rule panel's field notice clears when the panel is cancelled or closed, focus returns after a region change, and the formula bar centres its text at any font size.
- In the Block editor, formatting changes keep their letters, deletes do not spread a format, and a deletion split by a concurrent insert no longer makes the page state undecodable.
- In the Block editor, a checklist's due-date or owner panel closes with the editor instead of staying on the page.
- An open Block editor tab no longer locks with "This page was changed outside the editor" when a page write through the room (HTML Clay's page API) saves the file: a file whose article rev is a page state the tab already holds is not a replacement.
- In the Block editor, work from an earlier session that the page already holds, or that holds no text, no longer opens the Recover work panel, and review rows can be dismissed.
- Highlight, code and warning colours in the Block editor's `light-1` theme no longer turn dark on a light page when the computer is in dark mode.
- In the Block editor, Shift+Down or Shift+Up beside an image, a divider or another block with no text no longer jumps the selection past it and scrolls the page away. The first press extends to the edge of the current block, and the next selects whole blocks through the image.
- In the Block editor, Shift+Right at the end of a block, or Shift+Left at its start, beside an image or another block with no text selects both blocks instead of jumping past the image and scrolling the page away.
- In the Block editor, an arrow key that selects a tall image, or a block selection that grows into one, scrolls the page only until the image's near edge shows, not by most of the image's height.
- In the Block editor, Enter or Escape in an image caption leaves the image selected. The next key used to act at the caret's old place, which could be far up the page, and scrolled there. Typing after Enter now starts a new line below the image.
- In the Block editor, Up and Down in the insert and slash menus scroll the menu's list to keep the highlighted row in view, and the list starts at the top each time the menu opens or its filter changes.
- In the Block editor, Backspace at the start of a line right below an image or another block with no text, or Delete at the end of a line right above, selects the block first instead of deleting it. A second press deletes it.
- In the Block editor, the empty "Add a caption" line under an image shows only when the image is clicked or while the caption is being typed. Selecting the image with the arrow keys no longer pushes the text below it down.
- In the Block editor, shrinking a selection back with Shift+Down or Shift+Up on the line beside an image no longer drops the image or scrolls the page away. The moving end goes to that line's edge first, and the next press selects whole blocks and keeps the image.

## [1.33.0] - 2026-12-11

### Fixed
- The comment moderation dropdown has its label above it, fits its text, and shows its arrow inside the box.
- Comments and replies keep their padding and the lines between them.

## [1.32.2] - 2026-12-11

### Added
- A toast appears when the programs a page uses are updated.

### Changed
- Share image card bindings are now `share-image-field`, `share-image-text`, `share-image-count-items` and `share-image-src`. The old names (`share-field`, `share-text`, `share-count`, `share-src`) still work, and the Share image section switches a saved card to the new names, its CSS selectors included, when you edit it.
- When HTML Clay refuses an action, the console warning links to the docs section that explains why.
- `exec` refuses a name built at run time with a console warning.

### Fixed
- Bundles sapjs 0.13.1, so an `editmode:contenteditable` element with no `bind` inside an `each=` row or a named template reports `E61`.

## [Unreleased]

### Changed
- Share image card bindings are now `share-image-field`, `share-image-text`, `share-image-count-items` and `share-image-src`. The old names (`share-field`, `share-text`, `share-count`, `share-src`) still work, and the Share image section switches a saved card to the new names, its CSS selectors included, when you edit it.

### Fixed
- Vendored the sapjs fix that reports `E61` for an `editmode:contenteditable` element with no `bind` inside an `each=` row or a named template.

## [1.32.1] - 2026-12-10

### Changed
- The guide shipped in the package (`@panphora/clayjs/guide.md`) now covers the comments, newsletter and analytics plugins.

## [1.32.0] - 2026-12-09

### Added
- `<div comments>`: public comments on paid Hyperclay sites, with owner moderation tools that load only for the owner.
- `<form newsletter>`: a newsletter signup form for Hyperclay sites.
- `?plugins=analytics`: cookieless first-party site analytics, also available as a standalone bundle.
- `clay.use("service:<name>")` calls a background service's operations, and the menu offers Install as service… for a service HTML file in HTML Clay.
- `clay.use("agent")` lets an HTML file linked to a Claude Code or Antigravity session notify that session, and ⌘J can send an edit request to a live session.

### Changed
- Vendored sapjs 0.13.0.
- AI edit warnings wrap instead of ending in an ellipsis.
- The build refuses a chunk import order mismatch.

## [1.13.1] - 2026-10-19

### Fixed
- Closing the free app download notice keeps an icon that reopens the download card.
- Minimized and previously dismissed notices retain download access after reload.

## [1.13.0] - 2026-10-17

### Added
- The guide now ships in the npm package as @panphora/clayjs/guide.md
- Page binding puts a ProseMirror editor on the replayed merge
- Page replay uses a hybrid replayed merge for text blocks
- Live adds a checkpoint nudge, requestCheckpoint, and flushable unsaved state
- Live stores get an internal rebase hook and delivery events for the page editor
- A live room double that follows the server's rules, floor, checkpoint flag and since

### Changed
- The src/ CORS header now uses one placeholder rule for every prefix, so _headers grows by one rule per release
- Bumped sap to 0.5.2 and synced the hypercms vendor bundle
- Removed eyebrow labels from every clayjs.com page
- Live state reads ask for the room's moves since the last applied seq

### Fixed
- The vendored sapjs no longer raises W30 after a visitor draft restore, and its warnings print as warnings

## [1.12.2] - 2026-10-16

### Added
- Message plugin for contact forms that send to the document's owner, using the host's bot check token
- Page plugin phase 1 with a ProseMirror vendor bundle, page schema and block record model

### Changed
- Vendored hyper-html-api 0.11.2, which keeps the leading newline in pre and textarea writes
- Card test drops the duplicate link check and an assertion that could not fail
- Download tab slides in from the right 3s after load, over 2.4s
- Download card shows only the pitch, the file and the download link
- Spec repo references follow the rename to malleabledocument

## [1.12.1] - 2026-10-16

### Changed
- `visitor-drafts` intro: shows the document's own `<template visitor-intro>` strip with a close button, unlocks page scrolling while it is up, and dismisses for good on close, scrolling past it, or reaching the end of the page
- The email sign-up moved into the download card; the About button and intro sign-up are gone
- The download card says "your work" in every document

## [1.12.0] - 2026-10-16

### Added
- `visitor-drafts` plugin: a visitor who is not the owner gets a private draft kept in their own browser, with an intro, a download prompt and an owner chip
- Guide section 14 on free documents, with the reading-list example

### Changed
- Vendors hyper-html-api 0.11.1: attribute presence reads, round-trip checks on writes, seed placement for empty lists

## [1.11.3] - 2026-10-15

### Changed
- Rewrote the visual guide around the save loop and state map
- Refreshed vendored sapjs, hyper-html-api, hypercms, and richclay

## [1.11.2] - 2026-10-15

### Added
- Ephemeral state: per-tab attributes that are never saved, synced, undone or counted as a change
- Tailwind plugin for ephemeral state, with docs in both guides and the reference and attributes pages
- Guide section on libraries that rewrite content
- Visual guide figure of the clay region tokens and what editor-ui bundles

### Changed
- Ephemeral state strips template contents, never marks region or form-state attributes, and undo scopes ignore tab-local attributes
- Ephemeral markers are judged by the merged element
- A peer that removes an ephemeral marker also removes this tab's value
- The extension pattern alone decides which attributes the strip removes
- Docs hide edit controls by mode by default, with editor-ui for UI a script changes
- Visual guide gives rung 4 one recommended way to build a rendered view, and rung 3 fields can use any editable component
- Visual guide has clearer try-it steps, next steps after the minimal example, clearer freeze and no-dirty tiles, and simpler rule cards and secrets box
- The polite pop newsletter ask loads from hyperclay.com
- Saving a 10,000-row page takes about 400 ms instead of 630 ms

### Fixed
- An autosave that arrives during an in-flight save is queued instead of dropped
- The dirty gate on batching pages clears only when nothing changed
- A marked disabled input keeps its state through merges
- Pages whose dropdowns contain an excluded option now save
- A [persist] dropdown with an excluded option saves the options a person picked

## [1.11.1] - 2026-10-14

### Changed
- Updated vendored sapjs to 0.5.0

## [1.11.0] - 2026-10-14

### Added
- `add-from`/`add-to` attributes that clone templates into lists
- clay.live, which exposes a live JSON tag as an in-memory object
- Op model for live JSON stores
- Live region token, and live tags are kept out of the merge
- clay.live fast lane client, with stream events, a bridge and data routes
- clay.live local tab lane
- clay.live checkpoints that save live changes every 8 seconds and when the tab is hidden
- clay.live write-back, confirmation and frames at file speed
- clay.live lineage stamp helpers (`textHash`, `stampOf`, `parseStamp`)
- clay.live frames now carry their epoch
- clay.live logged merges, a connection-checked fast lane, local hand-off and crash rules

### Changed
- clay.live fast lane does ordered state repair, packs frames by size, backs off on failure, and opens every tag
- JSON merge conflicts now show as readable rows in the conflict notice
- Presence squares are hollow for everyone, and the section notice hides itself after six seconds
- Guide updated to 7.9 with live data docs, and to sapjs 8.11 for 0.5.0 with notes on using sapjs

### Fixed
- clay.live applies ops exactly once across room changes
- clay.live file mode confirms ops only on this tab's own accepted save
- clay.live no longer creates sparse lists, and a deep set followed by a delete keeps its meaning

### Breaking Changes
- Removed the section-changed notice, since the editing marker already shows who is editing each block

## [Unreleased]

## [1.31.1] - 2026-12-07

### Changed
- No user-facing changes.

## [1.31.0] - 2026-12-07

### Added
- `clay.start(name, fn)` runs an app's first code before the page draws and passes `fn` an app handle.
- `app.editSession(open, { id, order })` opens an app's own editor in edit mode, and it stays open across code changes without a reload.
- `app.signal` aborts when the app's code is replaced, so what the old version started stops with it: listeners added with `{ signal }`, `clay.effect`, `onSnapshot` and `addDocumentTransform` hooks, and editor UI made with `app.editorUI`.
- `clay.use` lets a page use the powers a host or an app brings to it.
- Live code swap: a changed copy of an app's script runs its new version in open tabs, with no reload.
- A Share image section in the SEO sheet, with seven starter designs to step through, a card photo, a headline you type over, and an HTML and CSS editor.
- The Share image section previews the card live and shows the host's render status.
- An Install as app item in the menu installs the HTML file app.

### Changed
- `clay.start` now runs before the page draws and hands the callback an app handle. On an older ClayJS the callback runs after the page has started and receives `clay` itself.
- A changed stylesheet reloads in place.
- A code swap waits while a pointer is held down.
- If a swapped-in app script throws, the old version keeps running and a notice shows the error.
- A changed script that no app adopted shows a notice with Reload. Reload saves first and refuses while there is unsaved work, and a hidden tab with nothing unsaved reloads before it is shown again.
- SapJS 0.12: rows saved in the file stay out of merges, and a drawing made by `mount:` stays out of undo.
- The code attribute list (`clay-codeset-v3`) counts `use`, `bind:`, `with:`, `from:` and `mount:`.
- An app's stored data is kept by its app id, so renaming an app keeps what it stored.

### Fixed
- A tab no longer takes its own save back through live sync, so a save does not come back as another person's change.
- The Scoreboard share image design counts a page's item records as well as `data-item`, and hides a number with no matches instead of showing 0.

## [1.30.0] - 2026-11-28

### Added
- `editable="plain"` turns any element into a plain-text field: it is typable in edit mode and saved as just `editable="plain"`. It works inside templates too, so a row you add takes the caret at once and a single undo removes it.

### Changed
- Grip-dragging a block that a text selection crosses drags every block the selection touches.
- While you drag blocks, a copy of them follows the pointer and a drop line marks where they land. The blocks being dragged are no longer dimmed.
- Visitors see Image and File in the slash menu marked "Needs your copy". Picking one explains that pictures and files need a saved copy and offers a Download copy button, instead of opening a file chooser.

### Fixed
- When the editor mounts inside the article, the text stays where it first painted, on desktop and on phones.

## [1.29.0] - 2026-11-25

### Added
- Rich text fields support checklists.
- The visitor menu can create a new draft, duplicate the current draft, and switch to a previous draft.
- The settings menu can be filtered with allow and deny lists.
- A storage rescue card appears when the browser's storage fails.
- Screenplay documents can use the Courier Prime font, including in PDF exports.

### Changed
- The settings menu has a new icon and reordered sections.
- Menu submenus are styled, and on a phone the theme pill folds into the menu.
- The visitor draft chip labels owner-only actions more clearly.
- The download button now sits in the intro.
- A starter document's snapshot is saved only after the first edit.
- The owner chip is narrower on narrow screens.

### Fixed
- After switching to another draft with New or Previous, undo no longer replays edits from the draft you left. Duplicate keeps the history.

## [1.28.0] - 2026-11-23

### Added
- A live room offers recovery for work that was not saved.
- Hosts can submit a change to an ordered room with `orderedRooms.submit`.
- Visitor drafts now keep edits made in a sheet or another region that saves through a codec.

### Changed
- The save-size notice follows the page's theme.
- Sheet overlays follow the page's live theme, so they match the page.
- An upgrade writes the same page bytes as before.

### Fixed
- A sheet's undo history works after a repair.
- A sheet shows a notice to reload when its codec changed.
- On a phone, the sheet's add-tab control no longer collapses.
- The page menu's stepper arrows are centred.
- Page menu text stays readable in dark mode.
- Disabled page menu items look disabled.
- Live rooms and sheets keep working through reconnects and codec changes.
- Bevel controls keep their exact fallback colours when a theme is missing.

## [1.27.0] - 2026-11-20

### Added
- A page can hold a spreadsheet with tabs, a formula bar, cell selection and typing, formulas, undo and redo for each tab, and copy, cut and paste that keep formulas, values and formats.
- Sheet formatting and structure: bold, italic, underline, strikethrough, wrap, alignment, text and fill colours, number formats, decimals, borders, merge and unmerge, insert and delete rows and columns, resize and fit, freeze, and tab actions.
- Sheet data tools: fill series, sort, find and replace, paste special, a custom format dialog, function help with name completion, a keyboard shortcut list, a status bar, and Open link chips for http, https and mailto cells.
- Sheet import and export: CSV and TSV with a preview, and `.xlsx` with a preview of what will be added and what will not come across.
- Sheet rules: checkboxes, dropdowns, conditional formatting and colour scales, saved with the sheet and painted without writing into the file. A closed dropdown refuses a typed value outside its list.
- Sheet charts: column, bar, line, area, pie and scatter charts drawn from cell ranges, saved with the sheet and editable from a chart panel, including for readers without scripts.
- Sheet filters: a filter for each viewer on a range by values and conditions, never saved, with copy, delete, cut, Ctrl+Enter and fill skipping filtered rows.
- A phone layout for sheets: under 960 px the data tools move into More, under 760 px the toolbar is one row of 44 px tools, and touch selects without raising the keyboard until a second tap. A long press opens the cell menu with Cut, Copy and Paste, and round handles stretch the selection.
- `clay.newDocument` builds a copy of the page with its data emptied and starting values applied, and the host keeps it or the browser downloads it.
- New blank document is the first item in the owner and visitor menus on pages with API rules. It is offered only on pages with a starting values tag whose `keep` attribute names values to carry over, never blanks the site rule or theme, and keeps paid regions for the host.
- `clay.ai` and `clay.instructions` let a page ask a person's agent, copy the prompt and carry hidden instructions.
- `clay.region.own` lets an element own the bytes it saves, so a save costs the same at 0 and 20,000 cells.
- `clay.derived.register(repaint, { flush })` registers a derived repaint whose result is flushed before a save clones the page.
- Code highlighting loads JSX, Markdown and HTML grammars only when needed, and keeps highlighted lines balanced around quoted `>` and stray closers.
- A tab in edit mode reports unsaved edits to a host that announces `unsaved-report-v1`, so the host's Quit can ask.

### Changed
- A save includes the values a SapJS engine painted from an edit made in the same task.
- SapJS plugins load through ClayJS's plugin loader, and the first paint waits for `Sap.plugins.ready`.
- Saves refused while HTML Clay restarts for an update are sent again after `Retry-After` (2 seconds by default), up to 15 times, and show as retrying.
- AI edit refuses a reply that adds or changes instructions, programs, edit mode scripts or template code.
- AI edit also refuses `noscript` blocks, SapJS directives and stylesheets that read attributes into URLs, and run files never follow a redirect.
- Opening a sheet saves nothing, and saving writes every tab through SapJS's cached writer.
- When two tabs change the same sheet, the merge fails and ClayJS keeps the page, holds autosave and says it could not merge.
- Download a copy asks a local host for the file's own bytes.

### Fixed
- Edits made while a save is in flight are no longer marked saved.
- An edit made while the change hub is paused reaches autosave and the unsaved mark.
- A save made with undo or trash in the same task clears the unsaved mark.
- Owned regions keep edits made during pauses, merges and conflict holds, and a page stays unsaved when a region moved while a merge waited.
- CSV import handles files over about 125,000 rows without overflowing the stack.

## [1.26.2] - 2026-11-14

### Changed
- A page you left in Edit reopens in Edit when you come back to it with Back or Forward in the same tab. A reload still keeps Edit only within 30 seconds, and typing the address again opens the page in view.

## [1.26.1] - 2026-11-14

### Changed
- No user-facing changes.

## [1.26.0] - 2026-11-14

### Changed
- Undo and Redo now share one history for the whole page, across plain fields, rich text fields and the article. A step someone else changed is skipped with a notice.
- Undoing a block move brings words another tab typed into the moved block back to the block's original place, attributed to the person who typed them. Where that cannot be made safe, the words are set aside with a notice.

### Fixed
- Undo in a rich text field, including `clay-editable` and RichClay fields, no longer restores text a collaborator just changed.
- ClayJS's own panels use their own text-selection colours, so a page's `::selection` style cannot make their text unreadable.

## [1.25.1] - 2026-11-14

### Added
- `@panphora/clayjs/server/markdown` exports Markdown from the server.
- The `onSnapshot` and `addDocumentTransform` hooks accept `required: true`.

### Changed
- Dialog prompts, titles, paragraphs, labels and snippet code are plain text by default. Pass a `Node` to render markup.
- A callback passed to `onSnapshot` or `addDocumentTransform` that throws is skipped only when it left the clone unchanged.
- The data guard notice uses "Put it back" and "Keep the change" as its actions and shows relative times such as "1 minute ago".
- Quickcrop, toasts and notices follow the page theme on Bevel.
- Undo receipts carry a caret hint.

### Fixed
- The block editor caret stays visible below the sticky header.
- Undoing a toggle, converting a divider and moving a toggle keep a collaborator's edits.
- Markdown import keeps every relative path such as setup.sh and shot.png as a local file, never a web address.
- Negative money amounts read as -$162.40.
- Filled buttons keep their focus ring visible.

## [1.25.0] - 2026-11-13

### Added
- Visitors get Host and share online and Show draft bar in their menu while the trial bar is closed.
- The visitor menu lists earlier drafts, and restoring one keeps your current typing.
- A link marked with `clay-wait-drafts` waits up to 3 seconds for a visitor's last change to be stored before it navigates.

### Fixed
- A block-editor page with no live store tag can now save.
- A save hook that changes a field no longer creates an extra recovery copy when nothing else changed since the last save.
- A filled button in a generated tool keeps its label visible.

## [1.24.1] - 2026-11-13

### Added
- Unsent typing is kept in the browser's IndexedDB, one record per page, so a visitor's draft is still there after a reload.
- Work a tab had not sent when another tab ran Start over is kept aside as a recovery copy, with a notice, and typing from then on still saves.

### Fixed
- A saved document with a table of contents stays saved when the editor arrives after the page has settled.
- Reordering items by dragging no longer copies their text into the place they are dropped.
- The editor's shell moving into place as it boots is not recorded as a change to the document.

## [1.23.0] - 2026-11-07

### Added
- A visitor menu for people who do not edit, with an embedded shell.
- Looks and appreciation link items in the visitor menu.
- An owner notice that follows the page as you scroll.
- A Start over row in the visitor menu. It asks first, then deletes this browser's draft and reloads the page as its owner saved it.

### Fixed
- Menu stepper arrows run the newest callbacks and keep their section.
- When you keep a look, the kept theme stays in `html[look]`, so an upgrade paints it.
- An upgrade reads its `If-Match` stamp before it captures the page, so a save during the download fails the write instead of being lost.
- A tab with no stamp learns one before the capture, and the upgrade writes against exactly the stamp it was given.
- A view-mode tab copies the page at the moment it reads the stamp.
- A reopened storage error card keeps Download building the live page.
- Live sync keeps `<noscript>` content as text through merges and relay frames, including escaped text and `<template>` content, so fallback markup never moves into the page or gets saved into the file.
- Visitor drafts remember which draft they were built on, so a tab whose write another tab overwrote without seeing it merges both back instead of losing its work.
- A draft built on one from an older version is matched by its bytes, and a full history without a tab's write keeps that tab's rows.
- Start over gives the draft a new slot id, frees the old slot, and reloads the other tabs, so a discarded draft stays gone and their next save does not bring it back.

## [1.22.0] - 2026-11-06

### Added
- A page cover above the title, with upload, position, remove and undo. On a touch screen, hold for 250 ms to drag it.
- A self-contained export: one standalone readable page with every resource inlined, downloaded only once all of them resolve.
- Import Markdown from the slash menu. It previews the result and inserts it as one undo, and imported HTML blocks are cleaned and listed in the preview.
- Export as Markdown from More, with the losses and extensions listed before the download. The file downloads as `text/markdown`.
- Tables use native semantics with header ids and cell headers, plus a keyboard Table actions menu that resolves those ids when it runs.
- Mention, date and emoji in the slash menu, and icon, cover and reading copy in More.
- A page menu that docks in any corner, with a fixed item order: Undo, Redo, Ask AI, Open the CMS, Download a copy, Who's here, host links, a version line, hide until reload and a first-use notice.
- `clay.editPlugins`, `hostActions()` and `checkUpdate()` for documents that wire the menu.
- Host actions are a page to open (`{href}`) or something the host does when the page asks (`{post}`, same-origin), including Export as zip and Show in Finder or Explorer. A refused post says the host's reason.
- A document can place the menu in its own slot with `clay-menu-slot` and style it with a `clay-menu-skin` stylesheet. Menu items can carry a dismiss control.
- A look switcher in the menu for documents that ship style variants.
- ClayJS UI takes the colour behind it: toasts, the save chip, the save-size, stale-host and conflict notices, presence, AI edit, Bevel dialogs, the menu dock, its recall note and the SEO sheet follow the page's own scheme rather than the reader's preference.
- `clay.assets.load('uimotion')`, a motion engine that mounts, pauses off screen and respects reduced motion.
- Checklist tags always show an icon, a word and an overdue state.
- A checklist assignee popover: find or type a name, see the document's people with their item counts, and remove an assignee.
- A checklist due date popover: today, tomorrow, next week, a month grid with keyboard moves, and clear date.
- A per-document settings store that hides checklist assignees or due dates, kept in the file and shared with collaborators.
- A Document settings gear with switches for checklist assignees and due dates, and a Document settings row in the phone's More menu.
- Pie charts over the first value column.
- A chart block header with the title, the source table and Edit chart, and one inspector panel in place of the cascading settings menu.
- A new chart opens its inspector, and tables are named by their heading. A chart whose table was deleted can be pointed at another table or deleted.
- A `like` attribute turns any element into a like button counted by the host. A host that answers 404 or 405 has no likes, so clicks pass through.
- `clay:presence-ready` fires on the document when `clay.presence` attaches, so a template can wire presence without polling.
- `clay.plugins` names the edit plugins a live entry attaches.
- `createRooms({ compaction })` lets a page room compact its history: whole client updates only, one fenced compaction job at a time, and a proven checkpoint swapped in. Off by default.

### Changed
- The save chip says "Saving…" until your typing is saved, instead of "Shared, not yet saved".
- Editor UI, including the menu, notes, uploads, visitor drafts, page editor panels and toasts, mounts in shadow roots, so page CSS can no longer restyle it.
- In view mode the menu asks the host whether this person may save, and stays hidden when the answer is no.
- The More control shows on desktop too, holding text colour, highlight, icon, cover and the two exports.
- On a page that does not autosave its markup, Apply in the SEO sheet saves at once and keeps you in edit. Without the undo plugin it shows an Undo action that puts the head back and saves.
- Visitor drafts are keyed by the document's path. An old slot draft is copied once, and a visitor who only dismissed the intro keeps that memory.
- Two tabs of one visitor's draft merge their lists row by row, so each tab's new entries and edits survive without a conflict copy.
- Copying out writes real lists, a table with its header row, and Markdown-style plain text. A table copied between Documents pastes back as the same table.
- Recovery keeps a writer lock per page, so a tab no longer offers another open tab's records.
- Chrome on a Mac now gets Command shortcuts, and Undo and Redo are 44 px rows on a phone.
- Checklist shortcuts open the Assignee and Due date popovers, and Escape from a keyboard-opened popover returns to the text.
- A table with no number column is not offered as a chart source and says why, and a one-column table is not offered at all.
- A refused Cmd+Shift+E says why, through the menu's note when the page has no toast.
- Format refusals on underline, colours, highlight, Turn into Quote and the typed quote are shown as well as announced.
- Typing at 2,000 blocks takes a median of 14 ms instead of 27 ms.
- Collapse decorations after heavy deleting take 16.0 ms instead of 21.6 ms.
- The proof that follows an accepted save at 2,000 blocks drops from about 2 s to 28 ms.
- Documents over 300 KB prepare their save cooperatively, so typing stays responsive, and a save body over 1 MB goes out as a Blob of the same bytes.
- A large document's first save no longer freezes typing for the install's pairing pass.
- The save chip draws with Bevel only at the first input or save state, so a Document that loads the indicator pays nothing for it at edit ready.
- A resize on a full-width table keeps the other columns at their drawn widths, and double-clicking a column handle resets the table to the page width.
- The page full notice keeps only Download, and says to reload once content is deleted.
- A page whose compaction failed keeps taking edits up to its byte limit and refuses past it as full, instead of blocking every editor.
- A full compacting room checkpoints what it admitted and shows a blocked notice, with every typed character kept, and a save or leave is not reported done while unsent edits remain.
- A page on a host without live-data saves and reopens whole through the local lane in host mode.
- The upgrade run downloads the stored file and upgrades those bytes rather than the live page, and a used form keeps its values.
- A document that declares no data is refused on upgrade instead of being emptied.
- A visitor draft's download prompt asks Google for no fonts, so a visitor's browser makes no third-party request.
- `route.set` applies a new hash at once.

### Fixed
- Leaving edit saves this tab's own page input with one conditional checkpoint, so the text typed in this tab lands.
- A save the person asked for that a merge cancels mid preparation is captured again once the merge goes quiet, instead of being dropped.
- Leaving edit works on a page whose title has an icon or a cover.
- A bare underline read back from the document is an underline, so Mod-u shows and removes it.
- Tab leaves the table's add row and add column buttons, and an anchored menu with no room below opens above its anchor.
- A pasted document with a table among other blocks keeps its blocks instead of becoming one table.
- On a phone, a tap on the grip opens its menu instead of the trailing click closing it, and the caret stays clear of the bottom bar while typing.
- After each accepted save the journal moves its capsule onto the saved state, so typing after any number of saves is recovered after a crash or an offline close.
- A click anywhere in a table cell puts the caret in its text, so typing there reaches the model and the file.
- Editors of one Document share its stored merge state, so overlapping first edits and a reader switching to edit converge instead of leaving an editor read-only with its typing dropped.
- A journal from before a save that already holds all its work asks for nothing, so a close whose save landed unread no longer offers Recover work.
- A saved-lane stream that cannot open settles the reader's acquisition, so Edit on a host without one reloads at once instead of refusing after 15 s.
- Pages over about 3.4 million characters load instead of being refused as invalid.
- A merge that leaves the page different from what was saved marks a clean page dirty, so the convergence save runs instead of being skipped.
- Two-tab undo of a move no longer leaves a merged block or a lost tail.
- A reader projection keeps a table's visible header row when its cells are empty.
- A host that serves no document ETag no longer has every save refused, and a refused first write retries against the stored page's own tag rather than a weak HTTP one.
- A large page's prepared save is no longer cancelled by a source-map refresh queued before it began.
- The slash Quote, a refused formatted paste and the quote shortcut write nothing at a position a peer edit moved while the format gate waited.
- A plugin reconfigure keeps the features' view hooks; only an editor that goes away tears them down.
- A save attempt refused, or a prepared save cancelled, while an exit holds admission is replayed when the session resumes.
- A relay parses only a page with an article, Download and copy captures leave the save's relay alone, and no editing sender speaks during the exit barrier.
- Markdown import keeps loose lists' marks, export keeps emphasis off whitespace, one block opens a closed toggle, and a table's header line becomes its column names only.
- A long HTML Clay Document no longer refuses typing after heavy deleting.
- Presence stops publishing while you leave edit, and republishes your focused target if the exit is refused. A stopped reader's late presence import attaches nothing.
- Cmd+Z on a checkbox reaches the page's undo stack.
- A Bevel button keeps its detected scheme through hover, and the menu keeps its look while hidden and reads the page colour again when shown.
- A page the colour detector cannot read is treated as unknown, not as an error in the UI over it.
- A multiline preview description survives Done, the SEO panel sits above the dock and scrolls when tall, and Undo reads history made before the menu loaded.
- Hiding or dragging the menu closes Who's here, and presence frames no longer rebuild the open menu.
- A rename refusal shows above the panel, and Download names upload paths in full.
- The menu button ignores a page's button min-height and radius, and the list widens to fit longer Ctrl shortcuts.
- Typing in a new checklist item stays in it, tags redraw when the day turns, and a tab follows the first settings a peer writes.
- A chart title saves on Done and on a click outside, and an open inspector keeps a half-typed title and its focus through other edits.
- A pie folds rows past six into Other and grows to fit its legend, and an all-zero pie stays a pie.
- A slash dismissed with Escape stays text, and another person's edit no longer reopens it.
- A desktop mouse drag of a block is recorded for undo, and Chrome's pointercancel at the start of a native drag no longer ends the press.
- The menu's Edit switch keeps focus through a live switch, the SEO sheet offers Upload image once edit goes live, and kept undo copies are offered after a reload once the undo plugin is attached.
- Insert from the selection bar opens beside it, and phone popover search and month buttons are 44 px.
- A refused command says so, an edited slash word reopens the menu, and no "Stored on this device" chip shows while typing.
- A refused cover move never announces success.

### Removed
- The floating CMS toggle is gone, and the menu plugin loads whenever the CMS is enabled.

## [1.21.0] - 2026-11-05

### Added
- A page cover above the title, with upload, position, remove and undo. On a touch screen, drag it with a 250 ms hold.
- A self-contained export: one standalone readable page with every resource inlined, downloaded only once all of them resolve.
- Import Markdown from the slash menu. It previews the result and inserts it as one undo, and imported HTML blocks are cleaned and listed in the preview.
- Export as Markdown from More, with the losses and extensions listed before the download. The file downloads as `text/markdown`.
- Tables on native semantics, with header ids and cell headers, plus a keyboard Table actions menu that resolves ids when it runs.
- Mention, date and emoji in the slash menu, and icon, cover and reading copy in More.
- A page menu that docks in any corner, with a fixed item order: Undo, Redo, Ask AI, Open the CMS, Download a copy, Who's here, host links, a version line, hide until reload and a first-use notice. SEO settings opens as a full-width panel that pushes the page down.
- `clay.editPlugins`, `hostActions()` and `checkUpdate()` for documents that wire the menu.
- Host actions are a page to open (`{href}`) or something the host does when the page asks (`{post}`, same origin), with Export as zip and Show in Finder/Explorer slots. A refused post says the host's reason.
- A document can place the menu in its own slot with `clay-menu-slot` and style it with a `clay-menu-skin` stylesheet, and a menu item can carry an x through `dismiss`.
- Editor UI mounts in shadow roots, so page CSS no longer restyles the menu, notes, uploads, visitor drafts, editor panels or toasts.
- ClayJS's own UI follows the colour behind it: toasts, the save chip, the save-size, stale-host and conflict notices, presence, AI edit, dialogs, the menu dock and the SEO sheet take the detected page scheme instead of the reader's preference.
- `clay:presence-ready` fires on the document when `clay.presence` attaches, so a template can wire presence without polling.
- `clay.assets.load('uimotion')`, a motion engine that mounts, pauses off screen and respects reduced motion. Its debug bar is editor UI and never saved.
- Checklist assignee and due date popovers: find or type a name, see the document's people with their item counts, remove an assignee, and pick today, tomorrow, next week or a day from a month grid with keyboard moves.
- Checklist shortcuts open the assignee and due date popovers, and Escape from a keyboard-opened popover returns to the text.
- Checklist tags always show an icon, a word and an overdue state.
- A per-document settings store that hides checklist assignees or due dates, kept in the file and shared with collaborators, with a settings gear panel and a Document settings row in the phone's More menu.
- Pie charts over the first value column. A chart whose source table is gone remembers which table it lost and can be pointed at another or deleted.
- A chart header with the title, the source table and Edit chart, and one inspector panel in place of the cascading settings menu.
- A like plugin: a `like` attribute turns any element into a like button whose total the host counts. A plain 404 or 405 means the host has no likes, so clicks pass through.
- Copy-only content can be marked and is stripped from downloads, recovery and upgrade exports. A download that fails is reported in visitor drafts.
- Visitor drafts are keyed by the document's path, with the old slot draft copied once, and two tabs of one visitor's draft merge lists row by row.
- An Undo action in the SEO sheet's toast on a page without the undo plugin.
- A per-page writer lock in recovery, so two open tabs never offer and keep the same text twice.
- `clay.plugins` names the edit plugins a live entry attaches, so feature checks through it see them.
- Page rooms can compact their stored history: `createRooms({ compaction })` admits whole client updates, runs one fenced compaction job at a time and swaps in a proven checkpoint. Off unless a host asks for it.

### Changed
- Documents over 300 KB prepare their save cooperatively, and typing never cancels it. A save body over 1 MB is sent as a Blob of the same bytes.
- Typing at 2,000 blocks takes a median 14 ms instead of 27 ms, by reusing the walk and skipping a render or structure repair that would change nothing.
- Collapse decorations are built in one linear pass and a toggle's widget is found by binary search: 21.6 to 16.0 ms median after heavy deleting.
- The proof that an accepted save is recoverable at 2,000 blocks drops from about 2 s to 28 ms.
- The live lane engine and local transport load when a lane is built, taking 8,287 B off the Document editor.
- The save chip draws on demand, so a Document that loads the indicator pays nothing for it at edit ready. It says Saving… until the typing is saved.
- The More control shows on desktop too, holding text colour, highlight, icon and cover plus the two exports.
- In view, the menu asks the host whether this person may save and hides itself when the answer is no.
- A refused Cmd+Shift+E says why, through the menu's note (`clay.menu.note`) or a toast when the page has one.
- Chrome on a Mac reports macOS and gets Command shortcuts, the menu list widens to fit longer Ctrl shortcuts, and Undo and Redo are 44 px rows on a phone.
- Tab leaves the table's add row and add column buttons, and a menu with no room below opens above its anchor.
- A click anywhere in a table cell puts the caret in its text, so typing there reaches the model and the file.
- Double-clicking a column handle resets the table to the page width, and a resize on a full-width table keeps the other columns at their drawn widths.
- Copying out writes real lists, a table with its header row, and markdown-style plain text. A table copied between Documents pastes back as the same table.
- A pasted document with a table among other blocks keeps its blocks instead of becoming one table.
- A table with no number column is not charted and says why, Table actions offers Chart this table, and a one-column table is not offered as a chart source.
- A pie folds rows past six into Other and grows to fit its legend, and an all-zero pie stays a pie.
- Insert from the selection bar opens beside it.
- Format refusals on underline, colours, highlight, Turn into Quote and the typed quote are shown as well as announced, and a newer-format refusal says its own message.
- An upgrade carries a page document's article and page stores whole into the new version, downloads the stored file and upgrades those bytes, and keeps a used form's values. A document that declares no data is refused instead of emptied.
- Two editors of one Document keep its stored merge state, so overlapping first edits and a reader switching to edit converge instead of leaving an editor read-only.
- A merge that leaves the page different from what was saved marks a clean page dirty, so the convergence save it asks for runs.
- Leaving edit quiesces commands. An open Markdown preview, a column rename, a chart title or a command waiting on format activation holds the exit by name, and blur commits the fields.
- Presence stops publishing while an exit settles, in-flight presence is per session, and a broadcast session stops with its edit session.
- The one-time edit note waits for `clay.ready` and stays away from a page whose plan includes the menu.
- Kept undo copies are offered after a reload once the undo plugin is attached, the menu's Edit switch keeps focus through a live switch, and the SEO sheet offers Upload image once edit goes live.
- On a page that does not autosave its markup, Apply in the SEO sheet saves at once, so the Document keeps its settings without leaving edit.
- The menu's SEO panel sits above the dock and scrolls when tall, and a version that is not plain dotted numbers is never called latest.
- The visitor drafts download prompt asks Google for no fonts, so a visitor's browser makes no third-party request.
- A page that is full says to reload once content is deleted, and its notice keeps only Download.

### Fixed
- `save.soon()` callers settle at every save return, including not-editing, refused, held, a closed session, a capture failure, a landed non-sliced save, view mode and a busy lane.
- A save the person asked for that a merge cancels mid preparation is captured again once the merge goes quiet.
- An attempt refused, or a prepared save cancelled, while an exit holds admission is replayed when the session resumes.
- A weak HTTP ETag never names a document, and a refused first write retries against the stored page's own documentetag, so a second owner keeps their text.
- Typing after any number of saves is recovered after a crash or an offline close: the journal moves its capsule onto the saved state after each accepted save.
- A journal from before a save that already holds all its work asks for nothing, so a close whose save landed unread no longer offers Recover work.
- Undo of a move across two tabs no longer leaves a merged block or a lost tail, and a cross-block delete after a peer's move keeps the surviving text.
- Typing after deleting takes an incremental walk for moved blocks, hidden runs and local splits.
- The slash Quote, a refused formatted paste and the quote shortcut write nothing at positions a peer edit moved while the format gate waited.
- A large page's prepared save is no longer cancelled by a source-map refresh queued before it began, and a large page's exit keeps its save permit.
- A cancelled sliced save sends the save queued behind it, and a parked autosave drains after a cancelled prepared save.
- Pages over about 3.4M characters load again: strict base64 checking scans for a character outside the alphabet instead of a per-quad regexp.
- A Document written by hand or by an agent, with no page tag, opens in the editor instead of waiting out an adoption it does not need.
- A Document on a host without live-data saves and reopens whole through the local lane in host mode.
- A saved-lane stream that cannot open settles the reader's acquisition, so Edit reloads at once instead of refusing after 15 s.
- A title icon or cover no longer blocks every later exit, since accepted bytes compare as parsed markup.
- An underline read back from the Yjs doc as a bare mark is an underline, so Mod-u shows and removes it.
- On a phone, a tap on the grip opens its menu instead of the trailing click closing it, and a caret scrolled into view stays clear of the bottom bar.
- A desktop mouse drag is recorded for undo, and Chrome's pointercancel at the start of a native drag no longer ends the press.
- A plugin reconfigure keeps the features' view hooks; only an editor that goes away tears them down.
- A slash dismissed with Escape stays text, and another person's edit no longer reopens it.
- Typing in a new checklist item stays in it.
- The chart title saves on Done and on a click outside, and an open inspector keeps a half-typed title and its focus through other edits.
- Checklist tags redraw when the day turns, and a tab follows the first settings a peer writes.
- Phone Document settings does not focus the editor.
- A table's visible header row is kept when its cells are empty, and a peer's edit no longer drops a keyboard resize.
- A multiline preview description survives Done, a rename refusal shows above the panel, hiding or dragging the menu closes Who's here, and Undo reads history made before the menu loaded.
- Safari focuses the rename field, invalid fields carry `aria-invalid`, and presence frames keep focus and stop rebuilding the open menu.
- The menu keeps its look while hidden and reads the page again when shown, a Bevel button keeps its detected scheme through hover, and a page the detector cannot read is unknown rather than an error in the UI.
- The menu's look listeners go on window explicitly, so the menu mounts where a bare listener would throw.
- `route.set` applies a new hash at once.

### Removed
- Hide menu is gone from the menu; hiding until reload remains.

## [1.18.1] - 2026-10-31

### Added
- A page cover above the title, with upload, position, remove and undo. On touch screens, drag it with a 250 ms hold.
- A self-contained export that inlines every resource and downloads only once all of them resolve.
- Import Markdown from the slash menu: it previews the result and inserts it as one undo, and imported HTML blocks are cleaned and listed in the preview.
- Export as Markdown from More, with the losses and extensions listed before the download; the file downloads as `text/markdown`.
- Tables on native semantics with header ids and cell headers, plus a keyboard Table actions menu that resolves ids when it runs.
- Mention, date and emoji in the slash menu; icon, cover and reading copy in More.
- `clay:presence-ready` fires on the document when `clay.presence` attaches, so a template can wire presence without polling.
- `clay.assets.load('uimotion')`, a motion engine that mounts, pauses off screen and respects reduced motion.
- A page menu docked in any corner with a fixed item order: Undo, Redo, Ask AI, Open the CMS, Download a copy, Who's here, host links, a version line, hide until reload and a first-use notice. SEO settings opens as a full-width panel that pushes the page down.
- `clay.editPlugins`, `hostActions()` and `checkUpdate()`.
- Host actions: a page to open (`{href}`) or something the host does when the page asks (`{post}`, same-origin), with Export as zip and Show in Finder/Explorer slots. A refused post says the host's reason.
- A checklist assignee popover: find or type a name, see the document's people with their item counts, remove an assignee.
- A checklist due date popover: today, tomorrow, next week, a month grid with keyboard moves, and clear.
- Page settings: a per-document store that hides checklist assignees or due dates, kept in the file and shared with collaborators.
- A Document settings gear with switches for checklist assignees and due dates, and a Document settings row in the phone's More menu.
- Pie charts over the first value column. A chart block has a header with its title, its source table and Edit chart, and one inspector panel in place of the cascading settings menu.
- A chart whose table was deleted can be pointed at another table, or deleted.
- A More control on desktop too, holding text colour, highlight, icon, cover and the two exports.
- Checklist shortcuts open the Assignee and Due date popovers, and Escape from a keyboard-opened popover returns to the text.
- `clay.menu.note`, where a refused Cmd+Shift+E says why.
- A look switcher in the menu for documents that ship style variants.

### Changed
- ClayJS UI follows the colour behind it on the page instead of the reader's preference: toasts, the save chip, save-size, stale-host and conflict notices, presence, AI edit, Bevel dialogs, the menu dock and its recall note, and the SEO sheet.
- Editor UI mounts in shadow roots, so page CSS can no longer restyle the menu, notes, uploads, visitor drafts, editor panels or toasts.
- The save chip says Saving… until the typing is saved, and no Stored on this device chip shows while you type.
- Documents over 300 KB prepare their save cooperatively, a save body over 1 MB goes as a Blob of the same bytes, and typing is never cancelled.
- A large document's first save no longer freezes typing for the source install's pairing pass.
- Leaving edit saves the text typed in this tab.
- Visitor drafts are keyed by the document's path, and an old slot draft is copied once and never lost.
- Two tabs of one visitor's draft merge lists row by row, so each tab's new entries and edits survive without a conflict copy.
- In view, the menu asks the host whether this person may save and hides itself when the answer is no.
- `clay.plugins` names the edit plugins a live entry attaches.
- Chrome on a Mac gets Command shortcuts, and Undo and Redo are 44 px rows on a phone.
- Phone popover search and month buttons are 44 px.
- A page on a host without live-data saves and reopens whole through the local lane, and a file a compacting room saved opens and saves on a legacy room and on the local lane.
- The download prompt asks Google for no fonts, so a visitor's browser makes no third-party request.
- A saved-lane stream that cannot open settles the reader's acquisition, so Edit on a host without one reloads at once.
- The page full notice keeps only Download and says to reload once content is deleted.
- A resize on a full-width table keeps the other columns at their drawn widths, and double-clicking a column handle resets the table to the page width.
- Recovery gives each page a writer lock, so two tabs never offer and keep the same text twice.
- An upgrade carries a page document's article and page stores whole into the new version, and a document that declares no data is refused instead of emptied. The run downloads the stored file and upgrades those bytes.
- The page editor's toolbar is darker with line icons on one grid, tables get gear controls, plus buttons are visible, the cover panel sits by the title and the selection bar matches the toolbar. An edited slash word reopens the slash menu.

### Fixed
- Typing at 2,000 blocks takes a median 14 ms, down from 27 ms.
- Collapse decorations build in one linear pass: 21.6 to 16.0 ms median after heavy deleting.
- The post-save proof at 2,000 blocks drops from about 2 s to 28 ms.
- Pages over about 3.4M characters open instead of being refused as invalid documents.
- Two-tab undo of a move no longer leaves a merged block or a lost tail.
- A cross-block delete after a peer's move keeps the surviving text.
- Editors of one Document keep its stored merge state, so overlapping first edits and a reader switching to edit converge instead of leaving an editor read-only with its typing dropped.
- A merge that leaves the page different from what was saved marks it dirty, so the convergence save it asks for runs.
- A requested save that a merge cancels mid preparation is captured again once the merge goes quiet.
- A large page's prepared save is no longer cancelled by a source-map refresh queued before it began.
- The slash Quote, a refused formatted paste and the quote shortcut write nothing at positions a peer moved.
- A plugin reconfigure keeps the features' view hooks; only an editor that goes away tears them down.
- Typing in a new checklist item stays in it.
- Tab leaves the table's add row and add column buttons, and an anchored menu with no room below opens above its anchor.
- A click anywhere in a table cell puts the caret in its text.
- A pasted document with a table among other blocks keeps its blocks instead of becoming one table.
- Copying out writes real lists, a table with its header row and markdown-style plain text, and a table copied between Documents pastes back as the same table.
- A table's visible header row survives even when its cells are empty.
- A Document written by hand or by an agent, with no page tag, opens in the editor instead of waiting out an adoption.
- An underline read back from the Yjs doc as a bare mark is an underline, so Mod-u shows and removes it.
- The recovery capsule moves onto the saved state after each accepted save, so typing after any number of saves is recovered after a crash or an offline close.
- A journal from before a save that already holds all its work asks for nothing, so a close whose save landed no longer offers Recover work.
- A weak HTTP ETag never names a document, and a refused first write retries against the stored page's own documentetag.
- The menu's Edit switch keeps focus through a live switch, the SEO sheet offers Upload image once edit goes live, `route.set` applies a new hash at once, and kept undo copies are offered after a reload.
- SEO Apply saves at once on a page that does not autosave its markup, and on a page without the undo plugin an Undo action puts the head back and saves.
- A refused Cmd+Shift+E says why in the mode note when the page has no toast.
- Cmd+Z on a checkbox reaches the page stack.
- A desktop mouse drag in a sortable list is recorded for undo, and Chrome's pointercancel at the start of a native drag no longer ends the press.
- On a phone, a tap on the grip opens its menu instead of the trailing click closing it, and a caret scrolled into view while typing stays clear of the bottom bar.
- Markdown: loose lists keep their marks, export keeps emphasis off whitespace, one block opens a closed toggle, and a table's header line becomes its column names only.
- A chart title saves on Done and on a click outside, an open inspector keeps a half-typed title and its focus through other edits, a pie folds rows past six into Other, and an all-zero pie stays a pie.
- A table with no number column is not offered as a chart source and says why, and a one-column table is not offered either.
- Format refusals on underline, colours, highlight, Turn into Quote and the typed quote are shown as well as announced.
- Checklist tags redraw when the day turns, and a tab follows the first settings a peer writes.
- An upgrade keeps a used form's values.

### Removed
- Hide menu is gone from the page menu.

## [1.17.0] - 2026-10-27

### Added
- `clay.assets.load(name)` loads OverType 2.6.1, marked 18.0.14 and highlight.js 11.9.0 (its core plus one file per language) from the document's own ClayJS release, so a document asks for a library by name and the host that serves ClayJS serves it too, offline included; none of them is in a page's boot graph.
- Typing `@` opens a picker of people from `clay.people`, and the person you choose is written into the text as a person mention.
- Date mentions write the date as ISO text with a date mark, read back as a `<time>` element, and a Today entry fills in today's date.
- An emoji picker offers 140 curated emoji, loads the first time you open it, and writes plain Unicode characters.
- The reader draws the shared presence roster, loading it with the first presence frame and clearing it when its stream closes.

### Changed
- `clay.morph(oldEl, newEl, options)` returns a Promise in every mode, and the merge engine downloads on the first merge instead of at boot.
- Underline, text color, highlight, quote, person mentions and date mentions go through the format gate before they are written, which raises the document's format first and refuses with the gate's code when the format does not allow it.
- Autosave spacing now adapts to how long a save takes, up to 30 seconds between saves.
- The editor loads chart and board code only for documents that have one, about 1.4 KB less at editor ready.
- The Underline, Text color, Highlight and Quote commands and their palette menu load on first use, about 771 bytes less at editor ready.
- The editor no longer loads its conflict copy builders at boot, about 3.9 KB less when a document opens for editing.
- In the light-1 theme, quotes are drawn without a left border.

### Fixed
- A page whose author wrote a title but no heading keeps that title when the editor opens it and on the server checkpoint, while an Untitled page still takes its title from the first heading.
- Typing done after a recovery capture is kept until a save covers it.
- The visitor intro now stands aside only for a hash the page was served with, not one the page writes when it boots.

## [1.15.2] - 2026-10-24

### Changed
- No user-facing changes.

## [1.15.1] - 2026-10-23

### Changed
- The minimized download tab now shows the label "Keep".

## [1.15.0] - 2026-10-23

### Added
- `clay.live(name)` (`?plugins=live`): a `clay="live"` JSON script as an in-memory object for games and other fast-changing state. Writes are ops (`set`, `delete`, `add`, `update`, or plain assignment through `data`), every tab sees them at once, and checkpoints write the value back into the file every 8 seconds and on hide or close. `clay="live ephemeral"` shares a value that is never saved.
- Fast lane on hosts that advertise `live-data` (hyperclay.com): one room per document orders every change; tabs that join late or miss a change fetch the room's state, and only the room's writer saves checkpoints.
- Local tab lane: on other hosts, tabs of one document in one browser share live stores at full speed through a BroadcastChannel, with one tab running the room.
- Live tags carry a `live-at` stamp written by checkpoints. An outside save of a live tag merges with live play instead of restarting the room, a sequencer hand-off keeps every accepted move, and a change is never counted twice.
- `live` region token, and `setSaveHeader()` in the save core
- JSON merges keep list positions for same-length lists, take per-path `merge-key`, keep the authored formatting, and report conflicting keys in the conflict notice
- `add-from` / `add-to` attributes: a button that adds a list item from a `<template>` in edit mode, with a fresh `data-id` and its first field focused, no script needed
- `ephemeral` attribute for per-tab state on saved elements: `ephemeral="selected"` is never saved, synced, undone or counted as a change, and incoming merges leave it alone. `clay.ephemeral.add/remove/toggle/has` edit it, and the Tailwind plugin `@panphora/clayjs/tailwind` adds the `ephemeral-selected:` variant
- `ephemeral:NAME` markers make an element's own attribute per-tab (`<details ephemeral:open>`); `open` on `<dialog>` is per-tab by default
- The `derive` plugin loads the sapjs core for a page with a `[sap]` root, in view mode too, so declared values paint and ClayJS treats them as derived. Full sapjs loaded by your own script takes over, and `exclude=derive` opts out.
- The `page` plugin includes upload, so a Document's image blocks store dropped files. On a host that stores no files the editor offers to embed the file instead, and `exclude=upload` opts out.
- `styleWithLegacyId()` takes extra region tokens, applied so adopting an old saved copy is never an undo step.

### Changed
- Painted values (`attr:`, `class:`, `css:`, `text` and `show` output) are saved with the file but are never an edit: comparisons strip them, the dirty, autosave and undo lanes ignore them, and every merge input drops them.
- A page with a `[sap]` root is clean the moment `clay.ready` resolves, and an edit made while the paint engine boots still counts.

### Fixed
- Two tabs repainting the same total no longer conflict, and a tab nobody touched no longer turns unsaved.
- When a repaint leaves the page's painted values different from the file's, one clean, autosaving tab saves the painted page, once per file version in a browser, so several tabs repainting the same disk frame save once.
- Paint error output (`sap-error`) is never saved, and is stripped from every save and merge capture.
- A paint rule that throws no longer stops the boot mount phase, and a held boot releases itself after 10 seconds.
- Download my copy keeps painted values, and Revert to mine repaints before it saves.
- Backspace inside a toggle body joins the line above instead of leaving the toggle.
- Delete above a toggle keeps the toggle and merges only a plain paragraph: headings, list items and callouts keep their format.
- Backspace or Delete at the edge of a code block steps across instead of merging.
- Saved pages no longer carry the 49 KB page editor stylesheet. It is re-injected on each edit-mode boot, never in view mode, and older files drop it on their next save.

## [1.10.0] - 2026-10-12

### Added
- Editing marker outlines blocks other people are editing, with editing presence wired into live sync
- Index paths for blocks shared between peers
- Sync stream is suspended in a backgrounded workspace
- Test covering a journal-shaped page through boot, save and live sync
- Vendored sap with each=, data-id keys, data-* fields and the clay.ready mount
- clay-router.js for URL-hash routing as tab-local attributes

### Changed
- One shared person-face palette and initials across all surfaces
- Guide 8.11 covers each views, the hash router, frozen filter styles and data-id keys, with updated site freeze wording
- Docs describe freeze as a scratchpad and record-derived paints as saved content
- Live sync merges a frozen element, and only its contents stay per-tab
- Router state is treated as tab-local
- Prose now calls the format "malleable document"

### Fixed
- Changes queued before a pause are now delivered to every consumer
- Editing marker keeps one report in flight with retry, recomputes after sync, follows newly added blocks, and keeps avatars in place on marker-only frames
- Workspace background state survives a stream module that loads after the frame was backgrounded
- Sortable press guard leaves editor UI elements alone, so paints made during a click persist
- Vendored hyper-morph gives focused fields the merged text
- Vendored sap includes the each-row move and data-* field fixes
- Router keeps the path under `<base>`, stamps containers that arrive whole, and freeze never keeps a stamp

## [1.9.2] - 2026-10-10

### Fixed
- hyper-undo's keyboard shortcuts now apply inside OverType editor inputs (`.overtype-input`) in shadow DOM

## [1.9.1] - 2026-10-09

### Changed
- Split the ClayJS docs into sub pages, with redirects from the old URLs and Markdown copies of each page

## [1.9.0] - 2026-10-08

### Added
- Theme rules in ClayJS's shared controls
- Theme configuration for ClayJS's own UI
- People plugin can rename a name chosen in this browser
- People plugin with clay.me, clay.people and clay.author
- Browser test for conflict lineage protection
- App-building guide, visual guide and example apps, with a Markdown copy of every doc page
- clay.siteVisibility, a tab-local host attribute read once at boot

### Changed
- Dialogs and the name prompt now use the page's theme
- Guide now documents that uploads come back as /_/uploads/ host paths
- Dialog buttons are 44px tall on phones
- People plugin refuses email addresses as names and forgets a name on request
- ClayJS releases now run through the test box

### Fixed
- Sortable keeps authored attributes
- Sortable strips drag residue from snapshots
- Uploads no longer happen when the document has no upload block

## [1.8.2] - 2026-10-07

### Changed
- Propagation consumers no longer depend on hyper-morph

### Fixed
- Recovery of split groups is now guarded, and structural changes can no longer be undone

## [1.8.1] - 2026-10-05

### Changed
- Removed the redundant close action from AI edit results

## [1.8.0] - 2026-10-04

### Added
- Guided AI editing support
- AI edit status bar with Stop, Keep, Revert and X controls

### Changed
- Conflict protection now tracks elements through explicit lineage
- AI edit closes on click-away and keeps drafts

### Fixed
- Sync repairs stay recoverable across dirty holds and failed fetches
- Startup sync repairs itself from served versions

## [1.7.0] - 2026-10-03

### Added
- Page data API with readData and writeData in core
- Dialog sizing for coarse pointer devices

### Changed
- Updated hypercms and quickcrop vendor dependencies
- Refreshed HyperMorph vendor for shared CMS builds
- ClayJS UI now uses Bevel icons
- Finalized RichClay icons and menu skin
- clay.applyData now accepts rules and copies form state
- Save holds are tracked by named reason
- Documented data read/write APIs and clay-data changes
- Improved RichClay link editing and dialog skin
- Extra dialog content now inherits Bevel body type

### Fixed
- Conflict recovery now works with current HyperMorph records
- Refreshed RichClay link navigation guard
- Emptying a RichClay link URL now removes the link

## [1.6.1] - 2026-10-02

### Added
- ClayJS dirty state tracking and a flush API

## [1.6.0]

### Added
- `clay.conflicts` keeps every edit live sync replaces until the person chooses what to do with it
- One notice lists each edit another save replaced, and a save the host refused, and stays until the person chooses
- "Revert to mine" puts selected replaced edits back in one step: it checks the page afterwards, undoes everything if any check fails, and saves once
- The notice can download the replaced edits as a file
- `clay.markDirty()` for editors that write their own data where live sync cannot see it
- `clay:sync-applied` lists every unresolved conflict, not only the current frame's
- RichClay, Quickcrop and the CMS get generated skins that page CSS cannot restyle: RichClay and Quickcrop follow the page's colour scheme, and a CMS shell with `data-theme` keeps its own theme
- `clay.modal`'s `html`, `yes` and `no` accept a node
- `clay.modal` takes a `title`, drawn as a header with the close button, and a `width`
- `clay.saveToast = true` shows Saved as a toast, with the host's message, instead of on the indicator chip
- AI editing works on any page in edit mode: select text in any block and press ⌘J (Ctrl+J elsewhere), or click the AI chip at the end of the selection. A page no longer needs `[data-edit-id]` sections
- An AI edit request carries the selected text with its character offsets inside the block, so a repeated phrase is unambiguous
- A selection across top-level blocks opens AI edit for the whole page, with the selection quoted
- The selected words stay highlighted while the AI edit panel is open
- A host with AI editing switched off gets the panel with a note and no Send

### Changed
- A lost conflict no longer keeps the page dirty or holds the automatic save, and a save no longer clears it: the edit waits in `clay.conflicts` until the person acknowledges it. `liveSync.unresolvedConflicts` is now a read-only view of that ledger, so assigning to it throws
- Live sync on a tab with no unsaved edits merges only the part of the page that changed, when the change touches no script or template (hyper-morph 1.1.0's fast path)
- A merge keeps an edit with the element its id names, even when a copy of that element has identical content
- The peer merge base moves forward when the host accepts a save, so a frame built on that save no longer types a letter twice or shows a phantom conflict
- Injected ClayJS UI is built from a generated Bevel subset with system fonts, and page CSS can no longer restyle it
- Every injected surface uses it: the save indicator, toasts, modal, ask, confirm, tell, snippet warning, AI edit panel, stale host notice, presence, section bar and crop frame
- `closeHtml` always draws the corner close
- Quickcrop writes its crop geometry and RichClay its floating toolbar placement inline with `!important`, so page CSS cannot move them
- RichClay checks a descendant's own region marker on the element itself
- The close warning also counts unsaved work that has not reached the page yet
- Each save state shows in one place: the indicator chip shows Saving… and Saved, and with clay-ui loaded a failed or offline save is a toast that stays up until the next save succeeds
- Toasts, the modal, and ask, confirm, tell and snippet take the Hyperclay dashboard's styles. Ask, confirm and tell use the prompt as the dialog's title, with Cancel and OK or Confirm buttons, and Enter confirms
- The AI edit chip and bubble read "AI". The bubble sits left of the CMS's Edit content toggle, and a second click closes an empty panel
- The section changed bar sits beside the section it names and follows it as the page scrolls
- The CMS's Edit content toggle and RichClay's toolbar buttons use Bevel's raised button face and hover, and RichClay's Block style button is the normal toolbar width
- `ai-edit` brings `wire` with it. `?exclude=wire` turns it off
- While an AI edit's rewrite is on screen, every save waits, explicit ones included; a save asked for meanwhile runs after Revert
- A reply that adds a script, an inline event handler, a `javascript:` URL, `srcdoc` or an embedding element is refused before it is shown. It used to be applied with a warning
- The whole-page AI bubble only shows on pages built from `[data-edit-id]` sections
- ⌘J with nothing to open, or in a page's own field, is left to the browser
- The AI edit shortcut is ⌘J (Ctrl+J elsewhere). ⌘K is left to the page, so RichClay's link shortcut works in editable text

### Removed
- Classes and ids on injected UI (`.micromodal*`, `.toast*`, `#hyper-edit-*`, `.hep-*`, `.snippet-warning`) and the `--clay-notice-*`, `--clay-presence-*`, `--clay-section-*`, `--clay-indicator-*` and `--hyperclay-modal-*` custom properties: page CSS aimed at them no longer applies
- The toast theme exports

### Fixed
- An update from another tab no longer strips editors' runtime state (RichClay's editable regions stayed on the page but could not be typed into until reload), and a tab that started without a merge base no longer strips every editor on the first update
- A copied block keeps its content on the receiving tab
- A reorder of blocks without ids, merged under a disk change, keeps the page unsaved instead of being recorded as saved

## [1.5.3] - 2026-09-28

### Added
- Documented the boot refresh, which covers any content change made without a user action

### Changed
- Live sync seeds its merge bases at start again, and refreshes them at the boot settle
- Restored the 1.5.2 settle condition

### Fixed
- The settle refresh only runs on a tab nobody has touched, and skips unconfirmed saves and boot DOM changes near a click
- The settle refresh only replaces a start seed and never fills an empty merge base

## [1.5.2] - 2026-09-28

### Changed
- Documented a live sync known limitation where a late relay can arrive across an undo back to identical bytes

### Fixed
- Live sync now relays only the saves the host accepted, so a peer's refused save can no longer revert a saved edit
- Live sync conflict holds now release only for the version that refused the save
- Live sync retries relays of landed saves and never dedupes them away
- A capture that is not a save no longer moves the save's ticket

## [1.5.1] - 2026-09-27

### Fixed
- A phrase repeated across a non-breaking space now appears only once after a live sync merge

## [1.5.0] - 2026-09-27

### Changed
- Live sync now does a three-way merge on hyper-morph 1.0
- Live sync keeps an ordered disk base, keeps unresolved conflicts until they are resolved, and gives authored ids unique values
- Vendored hyper-morph now produces a merge report
- Rebuilt vendor and entry point bundles

### Fixed
- A save during live sync clears only the conflicts from before its capture, and a later conflict keeps the page dirty
- Paragraph splits and joins merge correctly during live sync
- Two paragraphs rewritten to the same text both land after a merge
- Words stay inside their block when a join meets a line break edit
- A new block typed beside a similar neighbour stays new text
- A new block that repeats a kept word stays new text
- A join beside a split of the same block keeps the split half's element
- Repeated-word splits and echoed joins merge correctly, and a join keeps the next block's element
- An edited copy of a block removed by a join counts only where the neighbouring block gained that text
- Vendored hyper-morph text merge, segment pairing and slot alignment
- Compatibility issues between vendored hyper-morph and hypercms
- A textarea keeps its leading newline through save and reload

## [1.4.0] - 2026-09-24

### Added
- ai-edit plugin that turns comments into AI edits
- Documentation for the ai-edit plugin
- Documentation for partial reprints and viewonly pages

### Changed
- Control state attributes are written only when a reload differs
- Managed attributes are saved in the author's original spelling
- Save verification failures print only the failing element
- Updated vendored hyper-morph to 0.5.4, which limits sync-ignore markers to the morph root

### Fixed
- A viewonly page no longer enters edit mode
- The host save token is stripped from saved bytes
- Text-only noscript content is written raw on save

## [Unreleased]

### Added
- Live-sync tabs share one connection on hosts advertising `sync-worker`. Hidden tabs release their subscriptions and resume with a document refresh. Older hosts and hosts with presence retain the direct transport, which now releases idle hidden-tab connections too.
- **`?plugins=source`: a save writes the file, not a fresh printout of it.** Every program that edits a malleable HTML file rewrites the whole file, because each one parses to a tree and serializes the tree back out, and a serializer does not reproduce its input. A save that changed nothing still rewrote about 88% of a hand-written document's lines: attributes reordered, quoting renormalised, `&` became `&amp;`, every tag reprinted canonically. Nothing was lost and the file was no longer the file anybody wrote, which made diffs unreadable, made an agent's formatting disposable, and manufactured most of the same-line collisions a concurrent editor has to merge.

  With the plugin, clay keeps the bytes the document was loaded from, pairs every live node to a byte range in them at boot, and on save copies source bytes for everything unchanged and prints only what changed. A no-edit save gives the file back byte for byte on every document it has been tested against, including thousands of generated ones saved again and again; where the renderer cannot reproduce one element exactly, that element is printed and the rest is still copied (below). An edit to one list row changes that row's line and no other. Single quotes stay single, unquoted values stay unquoted, attribute order is the author's, a bare `&` is left alone, indentation is untouched, and a `<pre>` keeps the leading newline that the HTML serializer cannot preserve.

  **The floor is the behaviour it replaces.** Every save is reparsed and compared against the page, node for node, before anything is sent. A difference names the node where it starts, and that element is printed the way the browser would print it while everything around it is still copied; the render is checked again, widening to the parent while it still fails. Only a failure that reaches `<html>`, or one with no element to point at, sends the ordinary full serialization. So does a render that throws, and every save on a page where the plugin never installed. `clay:save-reprinted` fires for each accepted save that needed either, with `detail.scope` `'partial'` or `'full'`, and `clay.source.stats()` counts them apart as `partialReprints` and `reprints`. Both are counted when the host accepts the save, not when it is rendered, so an autosave with nothing to send or a save the host refused counts nothing. A fallback nobody can see is how a reprint stays in the code for a year. The comparison is deliberately exact and shares no predicate with the renderer: a verifier that reuses the renderer's idea of what matters cannot see the renderer's mistakes, and an earlier version of this design proved it by writing `by <a>Ana</a> <a>Bo</a>` back as `AnaBo` with a green check.

  It installs nothing and changes nothing when the request for the file's own bytes fails, redirects, is not `text/html`, or returns a document whose doctype and document-level comments are not this one's. That last check is the only guard on the region no tree comparison can reach, since a tree comparison starts at `documentElement`: without it, a boot fetch that answered with an error page could write that page's doctype into somebody's file.

  **On by default, in edit mode.** It is not free: an HTML parser (parse5, about 48 KB compressed) and one extra request at load, both in edit mode only. It is on anyway because the fallback rate it will be judged on can only be collected from real pages, and a plugin nobody enables produces no number to judge. `?exclude=source` turns it off and gets the previous behaviour back exactly.

- **`clay.source.locate(el)` and `clay.source.text()`: where a live element is in the file.** `text()` hands back the bytes clay believes are on disk right now, and `locate()` hands back `{ from, to, line, column }` for a live element in those same bytes. Together they are what an editing tool needs beyond the save itself: read the file as it will be written, point at something in the live page, and express the change as a range in the file rather than as a DOM mutation. No ids written into the document, no map that has to survive a reload, no patch list to keep in step. Both are lookups over data the save path already builds.

  **The offsets and `column` are UTF-16 code units into `text()`, not bytes.** Slicing the string `text()` returns is exact. The same numbers handed to something that counts bytes write to the wrong place, silently, and only on documents with non-ASCII content: one line of `café 🎉 naïve` puts the same position at 51 code units and 55 bytes.

  `locate()` answers `null` rather than guessing, and the reasons are worth telling apart. The element was created after load, so it is not in the file yet; or it is an implied `<html>`, `<head>` or `<body>` the author never wrote and that holds nothing, so there are no bytes to point at; or the plugin never installed, which makes the answer missing for the whole document rather than for that one element. `stats().installed` and `stats().refused` separate the last case from the first two.

### Changed
- Live sync merges three-way: the last synced state, this tab's edits, and the incoming change. A tab with unsaved edits now takes another tab's or the file's change without losing either side. Where both changed the same words, the incoming change wins. A change is held only when the tab has unsaved edits and no synced state yet.
- The convergence save after such a merge runs only on autosave pages. On a manual-save page the merged result stays local until the person saves.
- A paragraph split or joined in one tab while another tab edits it merges as edits: every word lands once, and the live paragraph, its synthetic id and the caret are kept.
- Where the incoming change wins over this tab's unsaved words, the page stays dirty until this tab saves again: the close warning holds, later frames do not clear it, and no automatic save runs over it. `liveSync.unresolvedConflicts` lists each conflict with the text this tab lost. Only a save captured after the conflict clears it.
- The file lane's merge base is the newest moment this tab agreed with the file, so a slow save response or a slow frame can no longer rewind it.
- Cloned elements that share one authored id pair by their synthetic ids, so each clone keeps its own content.
- `clay.morph` runs on hyper-morph 1.0 through its compatibility layer. Its signature is unchanged.

### Removed
- The region splice that protected dirty sections before a morph. The three-way merge replaces it.

### Fixed
- **A document containing one `<noscript>` would have fallen back on every save, forever.** The block is the one place where the answer depends on a flag neither half of the check controls. A browser parsed the page with scripting enabled, so the live tree holds the block's markup as a single text node; `DOMParser` always parses with scripting disabled, so reading the rendered bytes back turns that same markup into elements. The two trees could never agree, so the comparison rejected a render that was in fact exactly right, and the counter stage 2 reads would have carried a permanent false alarm. The comparison now hands both sides' content to one parser and compares the trees that come back, which is exact rather than tolerant: anything changed inside the block still changes the tree its markup parses to. Only Chromium could find this, and no file in the 198 document sweep contains a `<noscript>` at all.
- **A file could GROW on every save with the verifier green, in two shapes.** Both wrote the same bytes twice, and in both cases the duplicate was invisible to the tree comparison, so it accumulated silently: a page with `xmlns:xlink` grew by 59 bytes per save and one with a `<form>` written directly inside a `<table>` by 18. The first is a parse5 detail: it renames a foreign-content attribute in the tree, so `xmlns:xlink` arrives as name `xlink` with prefix `xmlns`, but keys its location map, as the DOM keys `attr.name`, by the name as written. Looked up by the renamed one, the attribute had no source range, its bytes were copied inside the surrounding run anyway, and the live copy was appended as if it were new. The second is a parser rule: a `<form>` inside a `<table>` is inserted and popped in one step, so nothing ever closes it and its reported end offset stays at its own `<`, which rewound the parent's copy cursor behind the tag it had just emitted.
- **The render is now also checked for parse errors the source does not have.** A parser discards some input rather than representing it, so a tree comparison cannot see it by construction: a repeated attribute is dropped during parsing, and a render that wrote one twice reparses to exactly the right tree. Counting, not presence, because real documents do already parse with errors and copying those back is correct.
- **An unquoted attribute value ending in `/` was corrupted.** An unquoted value ends at whitespace or `>`, never at `/`, so `<a href=x/>` has the value `x/`. That slash was read as the tag's own self-closing slash, cut off the copied value and written again before the `>`, giving `<a href=x//>`.
- **A CRLF file grew a blank line on every save that reprinted a text node.** The parser rewrites CRLF to LF before a text node ever sees it, so the check that strips whitespace the parser relocated past an end tag was comparing a normalized value against raw bytes and never matched. An unedited CRLF file was unaffected, and still keeps its CRLFs exactly.
- **Boot and every incoming live-sync frame ran the page's own `[onbeforesave]` and `[onbeforesnapshot]` handlers, and closed the undo batch.** Pairing inspects the page; it is not a save. Closing the batch split the user's undo history at a point they did not make, and the handlers are page-author JavaScript that was running once per frame instead of once per save.
- **A re-model the source check refused took the re-pair down with it.** The two fail independently now. A morph replaces live nodes, so the map has to be rebuilt whether or not the newly saved bytes modelled; skipping it left the map keyed by nodes no longer in the page, and every save after that reprinted the whole document.
- **Adding content at the end of `<body>` grew the file on every save, and so did adding it after an element left unclosed.** In the tree, whitespace after `</body>` and `</html>` belongs to the last text node inside body, so an element appended after that node wrote the whitespace a second time. The render now puts it back where the file had it. An element whose end tag the author left out, such as a final `<li>` or `<p>`, now gets its end tags written when something new follows it, so the new content does not parse inside it.
- **Attributes from a second `<body>` tag were written again on every save.** The parser merges them into the first `<body>`, where they have no bytes of their own, so they were appended as new each time.
- **Content rebuilt after load was printed even when nothing in it changed.** A `[freeze]` restore, a `[persist]` textarea and any `innerHTML` rebuild hand the save new nodes for content the file already holds. They are now matched to the file by exact content and copied.
- **A save with no edits rewrote attributes clay manages itself.** `inert-onclick=""` was saved as `inert-onclick="null"`; `inert-contenteditable="FALSE"` was made editable and saved back lowercased; `disabled="disabled"` on a `viewmode:disabled` input came back as `disabled=""`; and a `[persist]` input with no value gained `value=""`. Each is now written only when a reload would differ, and in the author's spelling.
- **A live-sync frame from disk left the source map describing the old file**, so this tab's next save copied the old formatting back over the other writer's. The disk frame's `clay:sync-applied` detail now carries `html`, the bytes now on disk, and the source map models them.
- **The host's save token went out in every save body.** htmlclay strips it on arrival, so it never reached disk, but the source map models the bytes a save sent and so described a root tag one attribute longer than the file. It is now removed before sending. The document id is kept, since htmlclay keeps it on disk.
- **`clay.source.text()` and `locate()` could answer for the file as it was before the last save**, because the model's refresh waited for an idle callback. They now run a waiting refresh first.
- **Two document shapes are now refused at install instead of rendered:** one the parser foster-parents content out of a `<table>` in, where the tree order and the byte order disagree so no forward copy of the source can be right, and one with no content inside `<html>` at all. Both already fell back on every save.
- **Nodes inside a `<template>` had no snapshot provenance.** A template's children are not its `childNodes`, they are its content fragment's, and the walk that pairs each clone node to the live node it came from stopped at the element. Nothing depended on it until now; `originalSnapshotNode` simply returned `null` for everything inside a template.
- **In Chrome, a save without the source plugin escaped every `<noscript>`.** The page holds a `<noscript>`'s markup as raw text, but the save serialized a copy in a document with no window, where the browser escapes it: `<p>` reached the file as `&lt;p&gt;`, a reload showed it as literal text, and each later save escaped it again. The same happened on any save the source plugin sent as a full serialization. Text-only `<noscript>` content is now written raw, as the page holds it.

## [1.3.0] - 2026-09-06

### Added
- **A stack of avatars showing who else is on the document.** One circle per participant the host named, initials inside, solid for somebody who can change the document and hollow for somebody reading it, plus a chip counting everyone the host did not name. It sits in the top right corner, and it appears only once there is more than one person on the page: somebody alone is told nothing at all. Who gets a name is the host's decision, taken per recipient from that recipient's own access. Nothing in the library asks for a name and nothing in it can widen what arrived. A full name reaches the DOM in one place, the hover label, and it is held in a closure until a pointer is actually on the circle.

  **Nothing this draws is ever saved, and nothing it draws reaches another tab.** Every element it creates carries `no-save no-watch no-snapshot`, the hover label included. `no-save` alone would have leaked: `captureForSaveAndComparison()` clones the document, hands that clone to peers on `clay:snapshot-ready`, and strips the save-only regions only after that, so a name kept out of the file still reached every peer on the document, including the visitor the host had deliberately answered with a count and no names. `no-snapshot` is the token that runs before the clone is emitted, which is why all three are on every root, and why the release-blocking test asserts that with two named people on screen neither name nor either roster id appears in `forSave` or in the clone peers receive.

  **It is gated on the host, not on the first frame.** A host that does not list `presence` among its discovery extensions draws nothing at all rather than an empty stack, which is what hyperclay-local, HTML Clay and makerclay do today. Read the absence as this release working correctly on those hosts, not as a fault, and it stays that way until they adopt the capability.
- **A notice when somebody else changes the part you are reading.** One dismissible line, `<name> changed this section`, shown when an applied live-sync frame carrying an author actually changed the editable region this reader was working in. Both of the obvious tests are wrong: every frame morphs `document.documentElement`, so "an ancestor was morphed" makes `body` an ancestor of everything and reports every unrelated edit anybody makes anywhere, and "an ancestor was replaced" misses the common case, because hyper-morph matches and mutates in place when a peer retypes a sentence. So the region's own content is compared across the morph instead. The baseline is recorded when the reader focuses the region and refreshed while they type, so their own keystrokes are never read as somebody else's edit, and it is re-recorded on every applied frame, named or not, so a change nobody is named for cannot be charged to whoever comes next.

  It is silent for this tab's own edits, for a frame carrying no author, for a frame the peer path held, and for a frame equal to what the page already has. It is silent on the saved lane by construction rather than by a rule of its own: the server stamps an author on live lane frames alone, so a visitor reading a public page is never told who wrote it. It offers `Dismiss` and nothing else, since an undo here would mean recovering displaced local work, which nothing in this library builds; unsaved local edits are already protected before the morph. It carries the same three runtime tokens as the avatar stack, for the same reason.
- `clay:sync-applied` carries `by`, the `{ id, name }` the host stamped on the frame that just applied, or `null` on a frame nobody stamped. It rides on the event rather than on the frame's arrival because a frame that held returns before the event fires, so nothing can name an author for a change this tab never took.

### Changed
- Both live-sync stream addresses now carry `client-id`, in the same kebab spelling as the rest of the query. It is the tab's own sender id, the value every outbound frame already carried and the one the host has been reading, so a host that reads it at admission knows the connection by the value its frames arrive under, and can tell two tabs of one signed out guest apart. A host that does not read it ignores an unknown parameter.

## [1.2.0] - 2026-08-29

### Breaking Changes
- **The save token is read under one name, `savetoken`.** `htmlclaytoken`, the pre-rename spelling, is no longer accepted as a credential and no longer turns edit mode on. Spec §9 names one save-token attribute, and carrying a second name in the save path indefinitely was the alternative, since "wait until every old host is gone" is a condition nobody measures.

  **This breaks documents served by HTML Clay 1.8.0 or earlier**, which inject only the old name. On those, the page stays editable, because that host also sets the edit-mode cookie, and every save fails: it posts to the bare `/_/save`, which that host does not route. **Upgrade HTML Clay to 1.9.0 or newer**, which serves both names and is the fix for every document at once. The library now says exactly this in the console when it finds the old name, rather than letting the page look like it is saving.

  The old name is still stripped from every save and still kept out of an incoming live-sync morph. What a host injects has to be removed whether or not this library reads it, or a live credential ends up written into a document or handed to another tab.

### Added
- **A notice when a save is refused.** A document whose host said no used to look exactly like one saving fine, while autosave sat suspended: the status chip that would have said so is a plugin, off by default, so most documents showed nothing at all. Core now shows one bordered line at the bottom of the page, "This page changed elsewhere. Your edits here are safe, and nothing will be overwritten until you choose.", offering `Load theirs` or `Keep mine`. It leads with the reassurance because that is what a person needs first: the bar arrives unannounced, and an opening clause about saving being paused reads as a failure when nothing has failed. Discarding arms for five seconds before it fires, since it is the only control here that destroys work with no undo, and Escape backs it out. Every declaration is set with `!important`, because a plain inline style loses to an author rule that carries one and `button { ... !important }` is something real pages do.
- **A notice when the host is too old to save.** A document served by HTML Clay 1.8.0 or earlier posts to a route that host does not have, so this library now says so on the page instead of letting the save fail silently. It stays off an explicitly editable page, since `?editmode=true` is a person at the keyboard asking and outranks the check.
- **A save that returns an `etag` sends the stamp on to the other editors,** carrying the bytes it just saved. A tab adopts a stamp only as part of applying the content that stamp describes, so no tab can come to believe it is in step with disk on the strength of a message that arrived before the content did. A receiver whose baseline already matches records the stamp and skips the morph, which is the common case.

### Changed
- **A save that times out is now recovered from, not guessed about.** Every save carries a `Save-ID`, an opaque id for that one attempt (spec §6, `receipts`). When a save times out, this library asks the host what became of it. If the host answers with that id, the write landed and the save is reported as the success it was, with nothing shown to anybody. Otherwise the save is sent again carrying the **original** `If-Match`, and the host settles it: nothing written means the stamp still matches and the save goes through; a write of this tab's own that landed after all means a refusal carrying its own receipt, which is recognised and finished quietly; and somebody else's write means a refusal carrying their bytes, which is the one case a person is shown.

  What this replaces was a guess in both directions. Taking the host's current stamp assumed the timed-out write was this tab's own, and the times that assumption is wrong are exactly the times someone else wrote, leaving the tab holding a stamp for bytes it had never seen and overwriting them on its next save with no refusal and no notice. Refusing to assume anything was safe but showed a conflict notice for a few seconds of bad wifi, which is nearly every timeout.

  Against a host that does not announce `receipts`, or one that cannot be reached at all, the older behaviour stands unchanged: the stamp is kept, the next save is refused rather than accepted, and the notice says the refusal may be answering the person's own timed-out save unless the host named a `changedBy`.
- **A refusal that is answering this tab's own earlier save is no longer reported as a conflict.** A `412` whose `saveId` this tab recognises is the host saying a late duplicate of this tab's own save is what moved the document. The stamp from that refusal is adopted and the save is sent again, rather than telling somebody they are in conflict with themselves.
- **A save queued behind one whose outcome is unknown waits instead of going out.** It used to be sent as soon as the timed-out save resolved, where it was refused, which is how a conflict notice appeared seconds after a person typed, unprompted, over what was really a network problem. The queued bytes are kept and still dirty, so they go out with the next save.
- `savetoken` is the documented name of the save token, in the reference and across the site.

### Fixed
- A document's durable file identity is no longer read as a save token. `documentid` and `htmlclayid` are injected by the host exactly as a token is, and need the same protection from an incoming morph, but they are not credentials and they do reach disk. They shared one list with the token spellings, so `saveToken()` returned an identity whenever the host had minted no token of its own, and the library posted to `/_/save/{id}` with credentials omitted and showed edit mode to every visitor. Identities have their own list now: still stripped before a save, still kept out of a peer's morph, never read as a credential.
- **The commit relay sends the bytes that save actually stored.** It read the last relay that completed, which lags the save whenever the response beats the 150ms send debounce, so a fast save fanned out old content carrying the new stamp. A peer applied those bytes, adopted that stamp, and its next save overwrote the newer version with `If-Match` matching all the way. The serialization captured for each save is now held through that save and paired with the stamp its own response carried, and the stamp is recorded after the morph rather than before, so a failed apply cannot leave a tab claiming a version it does not hold.
- **A disk change adopts the stamp on the frame rather than asking the host for one.** HTML Clay 1.9.0 sends the version stamp along with the changed content; a tab used to apply the change and then ask `/_/meta`, which answers about whatever is stored at that later moment, so a second write landing in between left the tab holding a stamp for bytes it had never seen. Frames that carry no stamp, an older host or a change too large to send inline, still fall back to asking.
- A bare stamp arriving with no content is dropped rather than adopted. It asserts "you are in step with disk" on no evidence: a stamp can outrun the content it describes, and a tab that recorded it would then overwrite the other save with its own older bytes on the next autosave, matching `If-Match` all the way.
- A stamp is no longer left stale after a live-sync hold clears. The guard re-seeds from the host, and only when both lanes are clear, since a background re-seed that could clear the stamp must never quietly drop the protection.
- The status chip drops its own `conflict` state rather than core learning that a plugin exists.

## [1.1.0] - 2026-08-28

### Added
- `clay.standalone.js`: the whole library in one readable file, for pages that must load with no network. Core, every plugin, every satellite and every vendored library, built from the same source by esbuild (`npm run build:standalone` writes `dist/clay.standalone.js`). Served at `https://clayjs.com/v1/clay.standalone.js` and under every pinned prefix from this release on, shipped in the npm tarball at `dist/`, documented at [clayjs.com/offline](https://clayjs.com/offline). It takes the same `?plugins=` and `?exclude=` params; they decide what runs, not what downloads. Every `clay.loaded.*` satellite promise exists without its own tag.
- `npm run build:standalone` regenerates the file alone; `prepack` builds it so every tarball carries it; pasted inline into a page it boots with the defaults.
- Conditional saves. On a host whose discovery meta lists `conditional`, every save carries `If-Match` with the etag this tab last saw, and a 412 is a refused save, not a failed one: the host wrote nothing. Autosave holds until a save lands; `clay.save.overwrite()` sends this tab's version unconditionally. Live-sync stamp frames carry the etag, so a tab in step with the document takes each new stamp while a held tab keeps its old one, and a cleared hold asks the host for the current stamp.
- A save-conflict notice: one line at the bottom of the page when a save is refused, with the two answers (keep this version, take the other). It is core, not a plugin, since the status chip that would otherwise say so is off by default.

### Changed
- The loader imports each module through a table of literal imports (`MODULES` in `src/loader-logic.js`) instead of computing `import(base + "/src/" + path)` at runtime, which is what lets a bundler see the graph. The URLs a page fetches from clayjs.com are unchanged. `boot()` keeps its `base` parameter, now unused: the entry and the loader are cached independently under `/v1/`, so the call shape between them cannot change.
- `sortable` imports its vendored Sortable by literal path too, so a bundler can see it; it reads `window.Sortable` with the module's default export as the fallback, whichever branch the UMD header takes. `src/lib/load-vendor-script.js` lost its last caller and is gone.
- The hypercms vendor bundle is updated.

### Fixed
- The sync serializer no longer reorders the root element's attributes. It stripped the tab-local ones and set them again afterwards, which appended them, so every save installed a baseline whose `<html>` tag never matched the live one again. On htmlclay, which splices its token in right after `<html`, that meant a close warning on every already-saved document and a full capture plus live-sync broadcast on every no-op autosave. The open tag is now serialized from a childless copy.

## [1.0.0] - 2026-08-27

### Breaking Changes
- **`https://clayjs.com/clay.js` is retired and returns 404.** Every clayjs URL now carries a version. `https://clayjs.com/v1/clay.js` serves the newest 1.x release and rolls forward within major version 1. `https://clayjs.com/1.0.0/clay.js` serves that exact release and never changes. Both forms exist for every satellite, so `/v1/clay-ui.js` and `/1.0.0/sap.js` replace `/clay-ui.js` and `/sap.js`. A saved document hardcodes its script URL in a `<script>` tag and has no update channel: no package manager, no lockfile, no way to reach it. The version has to be in the URL before those documents exist, not after.
- The npm tarball layout changed: the ten public scripts sit at `entries/<name>.js` rather than at the package root. `package.json` declares an `exports` map, so `@panphora/clayjs/clay.js`, every satellite subpath, and `src/*` all keep resolving. A URL that addresses the tarball path literally does not: `cdn.jsdelivr.net/npm/@panphora/clayjs@<version>/clay.js` is now `.../@<version>/entries/clay.js`.

### Added
- The entry scripts step out of an `entries/` path segment before resolving `src/`, so a CDN that serves package paths literally, jsDelivr and unpkg included, loads the module graph straight from the npm tarball. clayjs.com stays the documented CDN, and nothing changes there: `build.js` flattens `entries/` into each version prefix, so the segment never appears.
- `clay-editable`, `clay-persist` and `clay-autosave` are read everywhere the bare names are, with identical behaviour down to the option tokens, and are deliberately undocumented. clayjs spells its attributes without a prefix on purpose, but a saved document hardcodes them and can never be reached to migrate. These spellings exist in every 1.x build so that a file written today could be repaired by adding one attribute if a bare name ever stops being ours. An escape hatch added after a collision would be worthless.
- Pinned version prefixes are immutable, served with `Cache-Control: public, max-age=31536000, immutable`. `/v1/` keeps a short revalidated cache, because it rolls.
- `build.js` rebuilds every previously published version from the npm registry on each build, so shipping a new release can never make an older pin disappear, and it derives the rolling prefixes from every version that exists rather than from the working tree's own, so `/v1/` keeps serving the newest 1.x after 2.0.0 ships. Tarballs are cached locally, so a normal build stays offline.
- `public/versions.json` lists what is served: the latest release, what each rolling prefix points at, and every pinned version.
- `examples/notes.html`, a complete self-saving page you can download and open. `examples/README.md` covers the three ways to give it a save host: HTML Clay, hyperclay.com, or your own route.
- `docs/reference.md`, the full API reference, now in the repository. It is still served at `https://clayjs.com/llms.txt`.
- `.github/SECURITY.md`, plus `keywords` and `bugs` in `package.json`.

### Changed
- The repository top level went from 30 rows to 19. The ten public scripts moved into `entries/`, the jest configuration folded into `package.json`, the web-test-runner configuration into `conformance/`, and the Cloudflare `_headers` file into `website/`. None of this moves a served URL: `build.js` flattens `entries/` into each version prefix.
- README rewritten for a first-time reader; the reference material it carried is now `docs/reference.md`.
- CONTRIBUTING covers the repository layout, which files are generated and by which sibling repository, and how to run each test suite.
- `.gitattributes` marks the two generated bundles and the vendored sources, so GitHub stops counting 65 KB of minified vendor code as authored JavaScript.

### Fixed
- `build.js` refuses to produce a broken `public/` instead of exiting 0 with one. A registry read that fails for any reason other than "not published yet" now stops the build rather than silently emitting a site with every pinned URL deleted, and the local tarball cache is a second record of what was pinned, so a momentary registry lapse cannot drop one either. A version's bytes come from its published tarball as soon as it exists on the registry, so a deploy made between publishing and bumping the version can no longer rewrite an address advertised as immutable for a year. A prerelease in `package.json` is rejected outright: it would have taken `/v1/` from the released version and minted a pinned URL that vanished on the next build. Tarballs unpack into a staging directory and are renamed into place, so an interrupted extraction cannot be trusted forever as a complete release.
- The generated `_headers` rules name the path Cloudflare actually serves. Pages are served extensionless and the `.html` spelling answers with a 307, so rules naming only the file landed on the redirect and the pages themselves carried no `Cache-Control` at all. `build.js` also stops the build before the rule count reaches Cloudflare's limit of 100, which it would otherwise cross on its own after about forty releases and start silently ignoring rules.
- The entry scripts strip the query and the fragment before deriving their base URL. `clay.js?next=/a/b` split the base inside the query string and imported a path that does not exist, so the library never booted. The `entries/` step-out is now asked of the URL's pathname, so a host merely named `entries` is no longer mistaken for that directory and sent to another origin.
- **A custom element carrying a bare `editable` attribute is no longer turned into an editor** (richclay 0.3.0). `editable` is a common boolean property name on web components, where it means whatever that component decided and never rich text; clayjs was making such an element's rendered output typeable and writing that output into the author's file. The test is exact, since a custom element's tag name always contains a hyphen, and `clay-editable` is how one opts back in.
- The homepage loaded the retired unversioned `/clay.js`, which 404s. The script that follows it reads `window.clay.ready` without a guard, so the whole inline block threw and the demos, the mode toggles and the configurator did nothing.
- `THIRD-PARTY-NOTICES.md` cited `website/vendor/richclay.min.js`, a file that no longer exists.
- The README's description of what `build.js` emits was out of date.

## [0.7.4] - 2026-08-26

### Changed
- Site: clearer wording on the get-started page for how HTML Clay, the desktop host, is licensed. clayjs itself is unchanged and remains MIT-0.

## [0.7.3] - 2026-08-25

### Changed
- Update clayjs

## [0.7.2] - 2026-08-23

### Changed
- Listeners now receive the causing frame

## [0.7.1] - 2026-08-23

### Changed
- Update the vendored clayjs build

### Fixed
- Give the conformance hooks a realistic timeout so they no longer fail on slow runs
- Bound the CI job runtime and unblock the browser install on Node 26

## [0.7.0] - 2026-08-22

### Changed
- License: relicensed to MIT-0 (MIT No Attribution). Same rights, attribution no longer required for our code; vendored third-party files keep their original licenses (see THIRD-PARTY-NOTICES.md).
- Update quickcrop vendor to v1.1.0
- Update clayjs

### Fixed
- Split autosave and dirty-check comparison baselines

## [0.6.1] - 2026-08-19

### Changed
- Update hypercms vendor bundle
- Update clayjs

## [0.6.0] - 2026-08-18

### Changed
- Update clayjs

### Fixed
- Skip strip-from-comparison regions in the dirty gate

## [0.5.0] - 2026-08-17

### Added
- Scoped live sync so dirty regions survive incoming peer and disk frames

### Changed
- Updated the clayjs bundle
- Updated the hypercms vendor bundle

### Fixed
- Blockers in scoped live sync found during final review

## [0.4.3] - 2026-08-15

### Added
- CI test runs on Node 26

## [0.4.2] - 2026-08-15

### Changed
- Update clayjs

## [0.4.1] - 2026-08-14

### Changed
- Update clayjs

## [0.4.0] - 2026-08-12

### Added
- `clay.addDocumentTransform` for modifying the document before save

### Changed
- Updated clayjs

### Breaking Changes
- Removed the `window.hyperclay` compatibility shim
