# Changelog

Every version of EditRail (Editor Tool Rail before 1.0.1). The 0.1.x versions were development builds that were never listed on WordPress.org. The WordPress.org listing (`readme.txt`) shows only listed versions.

## 1.0.6

* A Saved sets button on the toolbar switches between saved sets in one press (#93). It sits first in the toolbar tail, before Help and Toolbar settings, and shows only when the author has at least one saved set. It opens the same flyout menu that nested tools use: one `menuitemradio` for each set, then a separator, then "Save the current tools as a set…", which opens Toolbar settings with focus in the set name field. The set whose slots equal the toolbar's slots, in the same order, is `aria-checked="true"`. When two sets have the same slots, only the first is checked. A press on a set calls `loadConfig`, the same as Load in Toolbar settings, and announces the same message. Both now get the message from `configLoadedMessage()`. Focus then goes to the rebuilt button, because the load rebuilds the rail. The menu reads the sets each time it opens. A save, delete or import rebuilds the rail only when the button appears or goes away (`reconcileSetsButton()`, which compares the rendered rail with the stored sets). Each `core/preferences` change runs the same check, so the button also follows a preferences attach that replaces the stored sets. A new checkbox in the Saved sets section of Toolbar settings, "Show a Saved sets button on the toolbar when you have a saved set", hides it. It is on by default and stored per user as `toolrail-sets-button-hidden` (`'1'` = hidden).
* The help panel's "Saved sets" section describes the button.
* A rail rebuild keeps focus on the same control. Before, `rerender()` sent focus to Select whenever focus was in the rail, so a rebuild the author did not start moved them. Examples are an extension that registers a tool and a set import that finishes after Toolbar settings closes. Now focus goes to the rebuilt button with the same `data-tool` id, and to Select only when that button is gone. When focus is on an item in an open flyout, the rebuild closes the flyout and focus goes to the rebuilt parent button. Before, focus fell to the page. `saved-sets` is a reserved tool id, the same as `settings` and `help`.
* A checked flyout item no longer has "check" in its spoken name. The check mark is CSS generated content (`content: "\2713"`), and NVDA read it as part of the name: "Snap to guides check, checked". The mark now has empty alternative text (`content: "\2713" / ""`), because `aria-checked` already gives the state. A browser without alternative text for generated content uses the first `content` declaration and still shows the mark.
* An account's first editor load keeps its default pins. On an account with no saved preferences, core loads the preferences with a REST request. When the response arrives, core replaces the whole `core/preferences` state (`SET_PERSISTENCE_LAYER`). `watchPersistenceAttach` repairs that wipe. Before, it stopped after the migration stamps survived any one dispatch. Other dispatches come before the response, so the watcher could stop too early. The response then wiped the pins and the stamps, and nothing repaired them. The rail still showed four pins, and `isReady()` returned true. The author's first pin change then saved a list without the defaults. On wp-env, this happened in 4 of 6 fresh first loads, 1 to 2 s after the stamps. The watcher now stays on for the whole page load and repairs each wipe. It sends `toolrail:prefs-ready` on the first settle and after each repair only.
* Section overview: the boxes follow the canvas after a reorder, also when the canvas updates late (#64). Before, the overview moved its boxes on a fixed schedule: one pass on the next frame and one pass after 220 ms. A canvas that applied a reorder later kept the boxes in the old layout. Now, while the overview is open, a `MutationObserver` watches the canvas body (`childList`, `subtree`). A `ResizeObserver` watches the root block list. It sees changes that add no node. Examples are an image that loads, a web font and a style change. After a change, the boxes move on the next frame, at most once per frame. The overview measures the document height again 220 ms later, with at most one measurement pending. This code reads the canvas and writes only to the overlay and the editor document, so it cannot trigger the observers. An editor without the canvas iframe keeps the timed passes.
* Section overview: a late height change in the canvas gets a new fit. Before, the store subscription measured the document height during the dispatch, before the canvas changed. The 220 ms pass then used that old height. Content that grew later, such as an image that loaded, could sit below the frame or past the pan limit. The observers now measure again after the change. When the editor replaces the canvas iframe while the overview is open, the overview fits the new canvas at once.
* Section overview: an open overview with no activity makes no DOM changes. Before, each heal set the zoom label's text, also when the text did not change. That is a `childList` mutation. The body observer answered it with another heal. So the label changed about every 110 ms while the overview was open. Now the label changes only when its value changes.
* Section overview: the boxes follow the canvas's reorder slide to its end (#78). After a reorder, the block editor slides each moved block into place with an inline `transform` (`useMovingAnimation`). A long move takes about 300 to 450 ms. At the end, the block editor clears the transform. Box rects include the transform. The last overview passes ran at the next frame and at 220 ms, both during the slide. Clearing the transform is a `style` change. It adds no node and changes no size, so neither canvas observer saw it. The boxes kept a position from the middle of the slide. In the new test, they were 3 px off in Chromium, Firefox and WebKit. At floor zoom, short boxes are about 3 px apart, so they could stand out of order. The WebKit drag stress test failed on this in 6 of 7 CI runs on Playwright 1.64 (#71, #76, #79). The canvas `MutationObserver` now also watches `style` attributes. The boxes move with the slide and stop on the blocks. The overview writes no inline style inside the canvas, so this cannot start a loop.
* Focus moves out of the canvas when a rail surface asks for it (#74). Two `focus()` calls run while the canvas iframe can hold focus: the "Add to toolbar" dialog opened by a drop from the canvas, and the sidebar edge's `pointerdown`, which prevents the default. In Playwright 1.64's Firefox 157, such a call did nothing: `activeElement` stayed the iframe, and no focus event fired. So the dialog's name field had no focus, and Escape during an edge drag went to the canvas and did not cancel the drag. Both now use `focusFromEvent()`. When the first call does not take, it tries once more on the next task, but only when nothing else took focus in between. Not checked in a released Firefox (see #61).
* Section overview: the state of one open overview is now one object (`ov`), made by `newOverviewState()` (#100). Before, it was 36 separate variables, and `closeOverview()` set them back one at a time. A value that a change forgot to reset then carried into the next open. Now 29 of them are fields of the object. `openOverview()` starts from a new object. `closeOverview()` releases the observers, timers, animation frames and listeners in the same order as before, and then replaces the object. The 7 values that must continue after a close stay outside the object, each with a comment that gives the reason. One fix comes from this: when the overview opened on a canvas it could not measure, for example an empty post, the zoom label could show the zoom of the previous overview. Now it shows the start value. Two new tests check this. One opens the overview again after a drill, a selection, a pan and a zoom, and expects the same level, selection, pan and zoom as the first open. The other expects 100% on a canvas the overview cannot measure.
* A site in another language can show the rail in that language (#120). Each rail script now calls `wp_set_script_translations()` with the `editrail` text domain, so WordPress loads the JSON translation file that a WordPress.org language pack ships for it. Before, no script made the call, so the toolbar, the Section overview, the dialogs and the screen reader messages stayed in English with a language pack installed. All seven rail scripts (#102) hold strings, so all seven make the call. On an English site, WordPress finds no file and prints nothing. A new PHPUnit test reads each rail file and fails when a file with an `editrail` string has no call.
* Escape during a grip drag keeps the stored position of the toolbar (#129). Before, a narrow window clamped a floating toolbar's offsets in memory, and Escape saved those clamped offsets over the stored offsets. In a wide window, the toolbar then stayed at the clamped place. Now a grip drag saves only on release. Escape puts the toolbar back where it was before the drag and writes nothing to `toolrail-position` or `toolrail-toolbars`. The tear-off of a docked toolbar at the start of a drag also writes nothing now. `setDock()` takes a new internal option, `save: false`. A release with no movement (a click on the grip) changes nothing and writes nothing either: it saved the clamped offsets the same way. Escape from a drag that started docked also puts the toolbar's offsets in memory back, so a later "Float" with no offsets does not use the abandoned drag place. Extra toolbars (#95) use the same path and get the same fix.
* Section overview: the overlay stays on the canvas when the toolbar moves to another edge (#118). Before, a move from the left edge to the right edge moved the canvas 53 px and kept its size. No window `resize` event and no `ResizeObserver` entry came, so the overlay kept its old position. It covered a strip that was not canvas and left a strip of the canvas uncovered. Now, while the overview is open, it listens to `toolrail:toolbars-changed`. Every dock change sends this event: Toolbar settings, `window.toolrail.setDock()`, a drag of the toolbar, and a change of the stored toolbars from another tab. The overview then places the overlay, its scale and its boxes again, the same as after a window resize. A toolbar that is added, hidden or deleted sends the event too, and it can also move the canvas.
* Section overview: Ctrl+Enter (Cmd+Enter on a Mac) adds the focused box to the selection or removes it, the same as Ctrl+Space (#119). The operating system can take Ctrl+Space or Cmd+Space before the page sees it, and the toggle is the only keyboard way to select boxes that do not touch. The keydown is prevented, so the button's own Enter click does not run, and focus stays on the same pick button. Ctrl+Space keeps every modifier it had before. Ctrl+Enter takes the same modifiers, so Ctrl+Shift+Enter and Ctrl+Alt+Enter toggle too. Chromium and Firefox fire no click for a modified Enter, so Ctrl+Shift+Enter is not a range click. Shift+Arrow is the keyboard range. A held key toggles one time only (`e.repeat` is ignored), for both keys. The help panel names both keys.
* Each extra toolbar can have its own colors (#96). The Appearance control in Toolbar settings changes the toolbar chosen under "Toolbar". With more than one toolbar, its legend names that toolbar ("Appearance: Animation"). An extra toolbar keeps its colors in its record in `toolrail-toolbars` (`appearance`: `{mode, bg, fg}`). A new toolbar starts with a copy of the main toolbar's colors. A record with no colors, or with a value this version cannot read (not an object, or a mode it does not know), follows the main toolbar's colors, and a save keeps that stored value as it is. Custom colors use `deriveAppearanceTokens()`, so the focus ring and the pressed markers stay at 3:1 or better. A color change from outside the page repaints the region in place and does not rebuild it.
* "Add to toolbar" lets the author choose the toolbar (#128). With more than one toolbar shown, the dialog starts with a "Toolbar" select (`#toolrail-adddialog-toolbar`, with a label). It lists the main toolbar, then each shown extra toolbar. A drop selects the toolbar that the block was dropped on, and the block menu selects the main toolbar. Focus goes to the select first. The block type section is built again when the choice changes, because a type can be pinned on one toolbar and not on another. The status message names the toolbar that got the pin. While the dialog is open, the select follows a change of the stored toolbars from another tab (`toolrail:toolbars-changed`): it drops a hidden or deleted toolbar, offers a toolbar that is shown again, and shows a new name. A choice that is no longer offered falls back to the main toolbar, and the block type section answers for it. At the moment of the pin, a toolbar that is gone still gets no pin: the pin goes to the main toolbar, and the message names it.
* A dock change in a narrow window keeps the stored float position (#141). Before, a narrow window clamped a floating toolbar's offsets in memory, and a dock change from Toolbar settings or `window.toolrail.setDock()` saved those clamped offsets. A later "Float" in a wide window then used the clamped place. Now the main toolbar keeps its stored offsets apart from its painted offsets, the same as an extra toolbar (#95). `savePosition()` writes the stored offsets, and it makes the painted offsets the stored ones only after a move, that is, a grip-drag release. A "Float" with no offsets, Escape on a grip drag and a window resize paint from the stored offsets, so a wide window gives back the chosen place without a reload. The stored value keeps its shape (`{dock, x, y}`), and `toolrail:position-changed` keeps its payload. Extra toolbars get the same fix: before, their dock change also stored the clamp. A new extra toolbar now starts from the main toolbar's stored offsets.
* An extra toolbar that goes from an edge to "Float" keeps its place. Before, it could float at the top of the editor (y = 0), also in a wide window, until a reload. `setDock()` saved before it built the new region, and the save repainted the toolbar while the old, docked region (full height) was still on the page. `setDock()` now saves after it builds the new region.

## 1.0.5

* The author can make the editor's settings sidebar wider (#28). The feature is off by default: a "Let me make the settings sidebar wider" checkbox in a new "Settings sidebar width" section of Toolbar settings turns it on, stored per user as `toolrail-sidebar-resize`. While it is off there is no handle, no Tab stop and no override, even with a stored width. A separator on the sidebar's inner edge (`role="separator"`, the APG window splitter pattern) changes the width, from core's 280px up to 640px or half the window, whichever is less. The same section has a "Width in pixels" field (Enter or leaving the field applies it, and a value out of range is held to the range) and "Narrower" and "Wider" buttons that step 50px, so a pointer user can set any width without a drag (WCAG 2.5.7). At its limit, each button is marked unavailable (`aria-disabled`) but stays in the Tab order, so focus never drops to the page. Or drag the separator, or Tab to it (the first stop in the sidebar) and use the arrow keys: Left and Right move the edge 10px, Shift+Arrow 50px, Home and End go to the narrowest and widest. Escape during a drag puts the edge back. Each change is announced ("Settings sidebar width: 400 pixels."). A double-click on the edge, or "Reset to default width" in the same section, returns to 280px. The width is stored per user under a new preference key, `toolrail-sidebar-width`, and applies on the next editor load. The canvas and a docked toolbar take the space that is left; a toolbar docked right stays past the sidebar.
* The override is CSS only, and only when the option is on and the width is not 280px: one custom property and one body class. With the sidebar closed, at 280px, and below the 782px breakpoint, where core shows the sidebar full screen, nothing is overridden. Core still opens and closes the sidebar. On WordPress 6.6 to 7.1, core animates the sidebar's wrapper to 280px; a short transition carries it on to the stored width, so the open is one movement.
* The help panel has a "Settings sidebar width" section.
* Toolbar settings and "Add to toolbar" no longer close when the author clicks inside them. A click on a label's text or on a heading moved focus to the toolbar region, outside the dialog, and the dialog closed. In Safari, a click on any checkbox or button did the same, because Safari does not focus those controls on a click. Each dialog now takes the focus itself (`tabindex="-1"`, the same as the help panel), so a click on a label also toggles its checkbox. This bug was present since 0.1.x.

## 1.0.4

* A keyboard user can insert an armed tool's block (#37). While a tool is armed, Ctrl+Enter (Cmd+Enter on a Mac) inserts its block after the selected block (after the last block of a multi-selection), in that block's parent. When the selected block is an empty paragraph (an unmodified default block), the new block replaces it, the same as core's inserter; a block that cannot be removed is kept and the new block goes after it. With no block selected, the block goes to the end of the post, the same as core's inserter. The key works on the toolbar, in the canvas, and when focus is on the page body (no element has focus). Everywhere else, such as the sidebar, keeps its own Ctrl+Enter, so core's Notes form still submits on it. Ctrl+Shift+Enter keeps the tool armed. A parent that refuses the block is handled the same as for a click: the insert moves up to the first parent that accepts it, or a notice says the block cannot be inserted and the tool stays armed. The new block is selected, and the insert is announced ("Heading inserted. Select is active."). Before, the canvas click was the only insert, so a tool armed with Enter was a dead end for keyboard and screen-reader users. Enter still arms and a second Enter still disarms, so the insert has its own key instead of a guess about how the arming press was made.
* Arming a flyout tool now returns focus to the toolbar button that opened the flyout. The flyout closed without moving focus, and its menu was removed from the page, so focus fell to the page body. Tools with an `onActivate` action are unchanged, because the action can move focus itself. A parent button shows as pressed while one of its flyout children is armed, so a press on it now disarms, the same as a second press on any armed tool. Before, the press armed the parent instead, with no announcement, and the button stayed pressed.
* The help panel describes the keyboard insert under "Inserting with a tool" and "Keyboard".

## 1.0.3

* Section overview: the picked section's reorder controls are seated where they obstruct no other section's box. The strip is about 213x58px and sat inside the box's top-left corner, so on a layout with narrow boxes — a theme whose canvas sizes a one-line paragraph to its content — it spilled over the next box and swallowed that box's pick button. It now tries inside, right, left and above, and takes the first spot that covers no other box's center (falling back to the least-covering spot). Wide boxes are unchanged.
* Section overview: the box that shows the reorder controls now paints above the other selected boxes. In a group selection, a selected box further down the document covered the controls where they overlapped it, so a click on the arrows picked that box and collapsed the group.
* The toolbar's one Tab stop now follows focus. After a click on a tool, or after a screen reader moved focus to one, Tab could stop on another toolbar button, such as Toolbar settings, instead of leaving the toolbar. Only the arrow keys moved the Tab stop before.
* For extension authors: `window.toolrail.refresh()` repaints the pressed state of every tool. Call it when your `isActive()` result changes for a reason the editor's data stores do not see, such as a pick mode you cancel yourself. Before, such a tool stayed pressed until an unrelated edit repainted the toolbar.

## 1.0.2

Fixes from the 2026-09-11 QA sweep (Playwright and NVDA; `private/qa-2026-09-11-editrail.md`).

* Escape returns the toolbar to Select from anywhere in the editor, not only from inside the canvas. A keyboard user who armed a tool with Enter had no Escape at all. The disarm is announced.
* A second press on an armed tool disarms it.
* Toolbar settings: the Pinned tools list and the Add a block or pattern search now come first, directly under the note that introduces them; Toolbar position, Tool names and Appearance follow. The dialog closes when Tab leaves it, so with the three groups first, six Tabs closed the dialog and 27 of its 34 controls were reachable only with Shift+Tab.
* A click into the canvas now closes Toolbar settings, the help panel, the Add to toolbar dialog and an open flyout, the same as a click anywhere else outside them. The editor iframe swallowed the outside click before.
* Pin from the search, Unpin, Move up, Move down, Save set and Delete announce their outcome to screen readers, in text under the list they changed.
* Enter in the "Save the current set as" field saves the set; saving with an empty name says "Type a name for the set."
* An armed click on the post title inserts at the top of the document instead of the bottom.
* An armed click inside an empty container that accepts the block (an empty Group showing its layout placeholder) inserts inside it instead of beside it.
* A tool's tooltip is its name, or its name and the author's description. The generic "click in the canvas to insert…" hint is gone: NVDA reads the tooltip as the description, so it was announced on every tool. The help panel explains inserting.
* Section overview: Tab stays inside the overview while it is open. Tab on the last control wraps to the first, and Shift+Tab on the first wraps to the last. Before, one Tab past the last section left the page for the browser's toolbar with the overview still open.
* Screen-reader test suite: `npm run test:sr` runs NVDA journeys through the toolbar, Toolbar settings, the Section overview and the help panel with Guidepup in a headed Firefox (Windows only; not part of `npm test`). See `docs/releasing.md`.

## 1.0.1

* Renamed the plugin to EditRail. The slug, the main file and the text domain are now `editrail`. The `toolrail_` prefix, the `window.toolrail` API, the `toolrail_tool_providers` filter, the script handle and the stored preferences keep their names, so pinned tools, saved sets and extensions are not affected.
* Upgrade note: the plugin folder and main file changed from toolrail/toolrail.php to editrail/editrail.php. A zip upgrade installs a second folder; delete the old toolrail folder after EditRail is active, so two copies do not load. A git deploy leaves the old path in active_plugins; activate EditRail again once. A CI checkout is not affected: wp-env activates by folder basename.

* Edit a pinned tool's name, description and icon: an Edit button beside each tool under "Pinned tools" in Toolbar settings opens an inline form. Empty fields use the block's own. The icon is up to three characters, or a Dashicon: a Browse icons button beside the field opens a searchable list of every Dashicon WordPress ships, and a typed name that is not one of them is refused. The description is the tool's tooltip and its accessible description. Stored per user under one preference key (`toolrail-pin-meta`) and removed with the tool when it is unpinned. Saved sets record the labels of their pins (`toolrail-set-meta`), carry them in set files as an optional `meta` object, and apply them when the set is loaded. `window.toolrail.getPinMeta()` and `setPinMeta()` read and write a pin's own entry.
* Extensions can store their own data on a pinned tool: `window.toolrail.setPinData(slot, namespace, value)` and `getPinData()`, plain JSON up to 2,048 characters per namespace, kept in the same entry so it is removed with the pin, saved with sets and carried in set files. The rail does not read it; a tool registered under the pin gives it meaning. Every change to a pin's entry fires the `toolrail:pin-meta-changed` window event.
* A WordPress Playground blueprint for the WordPress.org Live Preview (`.wordpress-org/blueprints/blueprint.json`), generated from `scripts/playground/`. It installs Typography Stylist too, pins that block with a custom name and description, creates a demo post, and opens the editor. `npm run playground` runs it against this checkout. Not part of the plugin zip.

## 1.0.0

First public release. Everything in the 0.1.x entries below is in it.

## 0.1.25

* Deleting the plugin from the Plugins screen now removes its per-user preferences (pinned tools, toolbar position, saved sets, colors and the help and inserter toggles) from every user account on the site, and on every site of a network. Deactivating keeps them. Before this, a reinstall found the old pins still in place.
* Fix: a browser kept its own old copy of the pins, toolbar position and saved sets forever, and could bring it back after the plugin was deleted and installed again. The copy is now removed the first time the toolbar loads against an account that already has those settings.

## 0.1.24

* Fix: the "Add to toolbar" dialog could open behind the editor's own panels (the Document Overview, the settings sidebar) with focus inside it. It now rises above them like the other toolbar surfaces.
* Fix: a pattern that is a single block with no children (a styled heading, a lone image) dragged from the inserter pinned the block type instead of the pattern. Every dropped pattern now pins the pattern. A block whose plain markup is identical to some pattern's whole content pins that pattern; the two cannot be told apart.
* Fix: a synced pattern dragged from the inserter before the site's pattern list had loaded pinned a broken reference. It now pins the pattern, which shows once the list loads.
* Fix: the dialog could say you cannot create patterns while the permission check was still running. It now waits for the answer, and a real refusal shows as the save's own error.
* Fix: a set file loaded or imported before the pattern list arrived reported its pattern pins as unavailable. They are counted only once the list has loaded.
* Fix: a toolbar rebuild during a drag from the toolbar could leave the toolbar refusing drops for the rest of the session.
* The "Block" tag on a search result is now part of the button's accessible name ("Pin the Quote block to the toolbar").

## 0.1.23

* Drag a tool from the toolbar into the canvas to place its block where you drop it, the way the editor's own inserter works. The drop line, the target and the insert are the editor's own. Clicking a tool still arms it, and the keyboard path is unchanged.
* Pin patterns as well as block types. The settings section is now "Pinned tools", and the search under "Add a block or pattern" lists your own patterns and the theme's and core's, each result tagged Block or Pattern. A pattern dragged from the inserter onto the toolbar pins that pattern. An armed pattern inserts a fresh copy at the click point; a synced pattern inserts a reference. Pattern pins travel in saved sets and stay hidden on a site that does not have the pattern.
* Drop a block from the canvas onto the toolbar to open a small "Add to toolbar" dialog: pin the block type, or give the block a name and save it, with its settings and contents, as one of your unsynced patterns, pinned to the toolbar. The same dialog opens from "Save as pattern and pin to toolbar…" in the block's options menu, for one block or several. The pin is a snapshot: editing an inserted copy never changes it.

## 0.1.22

* The Section tool is now the Group block, pinned by default at the head of the pinned blocks. Unpin it, move it, or put it in a saved set like any other pin. It inserts the Group block the same way the inserter does, so you pick a layout (Group, Row, Stack or Grid) after it lands. An account that already had the toolbar gets Group added once, ahead of its own pins; a toolbar you emptied stays empty. "Restore default tools" now restores Group too. A plugin that nests a tool under `section` now nests it under the pinned Group; if you unpin Group, that tool shows at the top level of the toolbar.
* Fix: with a tool armed, the editor's own "+" button between blocks (and at the foot of a Cover) took the click and opened the block picker instead of inserting the armed block. The "+" buttons are now hidden while a tool is armed; the drop line shown while you drag a block stays. A new checkbox under "Inserting" in Toolbar settings turns this off.
* Fix: an armed click in the gap between two blocks put the new block at the end of the document. It now goes between the two blocks, inside the same parent. In a Row, Grid or Columns layout the gap is read left to right (right to left in RTL), not top to bottom only.
* Fix: an armed click inside a block that does not accept the armed block (a Heading between two Columns, for example) inserted nothing and returned the toolbar to Select without a word. The block now lands right after that container, in the nearest parent that accepts it. If no parent accepts it, a message says so and the tool stays armed.
* The Help panel no longer opens by itself on your first visit. On a fresh account it opened under the editor's own "Welcome to the editor" guide, and the click that closed the guide closed the Help panel too. Open it from the "?" or from Toolbar settings.

## 0.1.21

* Two hooks for extension plugins: `window.toolrail.prefs` reads and writes per-user preferences under a `toolrail-ext:` key prefix, and `window.toolrail.getCanvasGeometry()` reports where the canvas is on screen, with its scale and pan. The first plugin that uses them is Toolrail Guides (rulers, guides and snap). A tool inside a flyout that turns something on and off now shows its state to screen readers as a checked menu item. Nothing else changes for authors.

## 0.1.20

* Section overview: select more than one block and move them as a group. Shift+click selects a range; Ctrl+click (Cmd on Mac) adds or removes one box; Alt+click removes one; a drag from empty space draws a rectangle that selects every box it touches. Each selected outline shows a tick mark, so you can see the full selection without color. The arrows and a drag on any selected box move the whole group — the blocks keep their order and land next to each other. Keyboard: Shift+Arrow extends the selection, Ctrl+Space (Cmd+Space) toggles the focused box, and every selection change and group move is announced with the count. Escape closes the overview, the same as the Done button; while you drag an outline or draw a rectangle, Escape cancels that first and says so.
* Locked blocks now show a padlock and the word "Locked". The marker stays visible when the block is part of a selection. A locked block stays where it is when the group moves, and the announcement says so. The group arrows stay available while any other block in the selection can move.
* A group whose blocks are not next to each other moves as more than one editing step, so undo can take more than one press for that move. A selection of neighboring blocks moves as one step — the same result List View writes.

## 0.1.19

* Closing the Section overview now takes you to the block you last picked, moved or stepped into: the overview fades out over a canvas already scrolled to that block — there is no scroll to watch — the block is selected, and the close announcement names it. With the "reduce motion" system preference set, the overview disappears at once instead of fading. If you touched nothing, closing still returns you to where you were scrolled, exactly as before.

## 0.1.18

* Tools that insert on a canvas click are dimmed while the Section overview is open. Before, they could be armed under the overview, showed as pressed, and could never insert. Dimmed tools stay in the arrow-key order and keep their names for screen readers; their tooltip says why. Select, Help, Toolbar settings, the overview itself, and tools that open a panel stay available. Opening the overview announces this once.
* The Help panel gains a section on what a highlighted tool means: an armed insert tool, Select when nothing is armed, or an open Section overview. The overview's tooltip says "open" while it is up.
* An open Section overview (or a plugin's open panel) now shows only the edge bar, not the filled highlight an armed tool has, so the two states no longer look the same. Help and Toolbar settings show the same bar while their panel is open.
* Provider API: a registered tool can declare `supports: { canvas: true }` (its action needs a canvas click) or `supports: { canvas: false }`. Without the field, tools that insert a block default to true and `onActivate` tools default to false. `window.toolrail.getMode()` returns the toolbar's mode, and the `toolrail:mode-changed` window event fires when it changes.
* Custom colors derive a dimmed-icon color that keeps at least 3:1 against the background; the Light and Gray presets carry one too.

## 0.1.17

* Fix: on a short post, opening the Section overview shrank the canvas to the height of the content, so the editor's gray background showed under the last block. The canvas now keeps at least the height it had before the overview opened; the zoom is unchanged.

## 0.1.16

* Fix: with the "There is an autosave" notice open, the Section overview fit the page to a space taller than the canvas really had — the bottom section sat below the edge and no amount of scrolling could reach it. The overview now measures the space below the notice, keeps the notice visible and clickable above the mode, and refits itself if the notice appears or is dismissed while the overview is open.
* Dragging a section sideways now works inside grids and columns: the drop marker turns into a vertical line between side-by-side blocks and follows the pointer across a row, instead of only up and down. Plain stacked sections drag exactly as before.

## 0.1.15

* "Reorder inside" now isolates the section you stepped into: it is centered in the viewport and everything outside it is veiled at 50%, so what you can move is the only thing at full strength.
* Fix: on entry the canvas background could visibly creep down the page for a second or more — the editor's own iframe transition was animating the overview's resize, and the measurement it was based on chased its own result. The zoom now sizes itself to the actual content, instantly, which also removes the dead space that could sit under the last section.

## 0.1.14

* Add Section overview: a toolbar tool that zooms the canvas out and outlines every top-level block, with a small name tag in the corner. Drag an outline to a new spot, or click it to reveal its reorder controls inside the lines — the content stays readable until you ask. Arrows move the block (fully keyboard-operable, every move announced; dragging is a shortcut, never the only way), "Reorder inside" steps into a section to reorder its blocks at their own zoom with a breadcrumb back out, +/− buttons zoom, and the mouse wheel pans long documents. While the overview is open, clicks cannot fall through to the document. Closing returns you to where you were scrolled. Reordering is an ordinary editing action, so the saved post is exactly what reordering in List View would produce — and deactivating the plugin still changes nothing about your content.
* The overview's zoom never shrinks a page's typical section below a usable size — on very long posts it stops at a floor computed from the content and lets the mouse wheel cover the rest, instead of fitting everything into one unreadable screen.
* Opening the overview sets aside the selected block (and its floating toolbar) for the mode's lifetime and restores the selection on close; the bar names the mode, and exiting is a labeled Done button with an Esc hint, inside a visible frame around the whole overview.
* Add "Restore default tools" to the Pinned blocks section of Toolbar settings: it re-pins whichever of Text, Heading and Image are missing, in their default order, and leaves every pin you chose exactly where it is. If nothing is missing, it says so; if the saved list cannot be read, nothing is changed and it says that instead.
* The Section tool now sits at the head of the pinned blocks, right after Select.
* The Shape tool is set aside until a later release; its spot on the toolbar is reserved.
* A block whose movement is locked shows disabled arrows in the overview instead of announcing a move that did not happen; the overview closes itself if the window becomes too narrow to show it.

## 0.1.12

* Wide mode is now controlled from Toolbar settings ("Tool names"), and the on-toolbar expand/contract button is opt-in from the same place — a permanent button at the toolbar's head cost space every author paid for a toggle few use often.
* Toolbar settings sections are separated by dividers, and Pinned blocks now sits directly above "Add a block" — the list you are managing and the search that adds to it read as one unit, with a new pin landing at the bottom of the list, right above the search.
* Fix: with custom colors, a pair measuring just under 4.5:1 could display as "4.5:1, below the 4.5:1 minimum". The shown value is now floored so it never contradicts the warning.
* Fix: a toolbar carrying more tools than the editor is tall scrolled as a whole, pushing Help and the settings gear below the fold — and its scrollbar stole width from the tools, which then showed a stray sideways scrollbar strip. Only the tools section scrolls now, with no native scrollbars: small step arrows appear when there is more to scroll, the grip and the Help/Settings tail stay visible at any height, and the mouse wheel, touch and keyboard all still scroll the tools directly.

## 0.1.11

* Add appearance settings: Dark (default), Light and Gray presets, or a custom background + text pair, in Toolbar settings. The presets meet the WCAG contrast minimums. With custom colors, the panel reports the pair's measured contrast in text and warns below 4.5:1; the pair still applies, and the focus ring and pressed markers are derived automatically so they never drop below 3:1.
* The drag snap preview keeps the editor's blue in every appearance — it draws on the editor, not on the toolbar.

## 0.1.10

* Add wide mode: a chevron at the head of a vertical or floating toolbar shows each tool's name beside its icon. The choice is saved to your account. Hidden on top and bottom toolbars, where a name per tool makes the bar too long.
* The toolbar keeps its one-tab-stop keyboard model in wide mode; the chevron joins the arrow-key order.

## 0.1.9

* Add a Help panel: a "?" button beside the settings gear explains inserting with a tool, pinning blocks, moving the toolbar, the keyboard model, and saved sets. It opens by itself once, the first time the toolbar appears for your account, and never again unless you open it.
* A checkbox in Toolbar settings hides the "?" from the toolbar; the panel stays reachable from a Help button inside Toolbar settings.

## 0.1.8

* Fix: the Toolbar settings note still said pinned blocks are "saved in this browser". They are saved to your account on this site since 0.1.6. The note, the integration doc, and stale code comments now say so.

## 0.1.7

* Fix: on an author's very first visit to the editor, the account-preferences attach could resolve after this plugin's own migration had already written the default pinned tools — silently wiping them the moment the attach landed.
* Fix: if the account-preferences store failed to save (storage quota, private browsing), the write appeared to succeed and reads kept returning the old value — unpinning a tool, for example, could silently fail to stick.
* Fix: an author's second browser could have its own real pins and position silently discarded during account-preferences migration, blocked by an unrelated stamp a first, empty-handed browser had already set.

## 0.1.6

* The toolbar position, pinned blocks and saved sets are now saved to your user account on the site (WordPress's own per-user editor preferences) instead of to one browser — set the toolbar up once and it follows you across browsers and devices. Anything you had already set up in this browser is carried over automatically the first time you open the editor.
* Preferences are per-site; set export/import remains the way to move a pinned arrangement between sites.

## 0.1.5

* Pinned blocks no longer show a hover × and the Delete key no longer unpins — accidental removal was one slip away, with recovery buried in settings. Removing a pinned block is now a deliberate act: the Unpin button in Toolbar settings, or "Unpin from toolbar" in the block's options menu.
* Screen readers now hear each tool's short name ("Heading (pinned block)") instead of a repeated wall of how-to instructions on every button; the instructions remain in the pointer tooltips.
* The upgrade step now seeds Text, Heading and Image for a browser whose slot list was emptied under an old build — back then they were fixed tools, so an empty list never meant choosing an empty toolbar. Removing them after this version still sticks.

## 0.1.4

* Fix: the focus outline on controls inside Toolbar settings still failed the contrast minimum after 0.1.3 — that panel was treated as a light surface when it is the same dark one as the toolbar. Every focus outline in the plugin now uses a single colour, checked against the surface it is actually drawn on.
* Fix: inserting two blocks in quick succession (the Shift-click repeat workflow) could delete the second one a moment after it appeared.
* Fix: switching back to Select immediately after an insert could delete the paragraph the click was meant to start.
* Fix: if browser storage started failing part-way through a session, pinned tools and saved sets could disappear until the page was reloaded.
* Fix: the upgrade step re-pinned Text, Heading and Image for authors who had deliberately removed all three.

## 0.1.3

* Fix: on upgrade, Text, Heading and Image silently disappeared from the toolbar for anyone who had already pinned a block or loaded a saved set. They are restored once, ahead of your own pins; removing them still sticks.
* Fix: clicking empty space below the content with a tool armed inserted the block you asked for AND left an empty paragraph above it.
* Fix: Tab moved out of the Toolbar settings panel and the flyout menus while they stayed open, and Escape then could not close them.
* Fix: import and saved-set results were shown on screen but never announced to screen readers.
* Fix: a set file listing the same block twice produced two toolbar buttons that could not be told apart.
* Fix: an import message could appear later, out of context, the next time Toolbar settings was opened.
* Fix: with browser storage unavailable (a private window, or site data blocked), unpinning appeared to work and the tool came straight back.
* Accessibility: the keyboard focus outline on the toolbar and flyouts now meets the WCAG contrast minimum for non-text (it measured 2.97:1 against the required 3:1). Controls inside Toolbar settings were missed and are fixed in 0.1.4.
* Accessibility: the "Remove" button under Pinned blocks is now labelled "Unpin", matching the name assistive tech reads out (WCAG 2.5.3 Label in Name).
* Accessibility: the toolbar keeps its pressed, focused and panel states visible in Windows High Contrast mode.
* Counts in messages now read correctly in the singular.

## 0.1.2

* Text, Heading and Image are now ordinary pinned blocks (reorder, remove, re-pin them like any other) instead of fixed built-ins. They seed as defaults the first time; removing them sticks.
* Export any saved set as a JSON file and import set files, including sets from other sites — blocks a site doesn't register are kept in the set and appear when their plugin or theme is active, with the outcome reported in text.
* Fix: a pinned core block (Cover, for example) showed an empty button — core block icons are viewBox-only SVGs with no intrinsic size, and nothing sized them.
* Tool flyouts now attach to pinned blocks too: a registered tool may name `parent: 'text'` (aliases the pinned Paragraph slot), a block name like `'core/paragraph'`, or a slot id.

## 0.1.1

* Add toolbar positioning: dock left (default), right, top or bottom, or float the toolbar. Drag by the grip to snap to an edge, or choose a position in Toolbar settings.
* Flyouts and the settings dialog now open away from the docked edge instead of always to the right.
* Toolbar arrow keys follow the toolbar's orientation, per the ARIA Authoring Practices for toolbars.
* Fix: focus could leave the settings dialog when reordering a pinned block to either end of the list.
* Fix: changes made inside the settings dialog moved focus to the toolbar.
* Fix: the settings gear could report an open dialog after the editor rebuilt the toolbar, taking two clicks to reopen.
* Fix: pinned-block icons leaked a React root on every toolbar rebuild.
* Fix: a half-typed saved-set name was discarded when the toolbar changed elsewhere.
* Fix: a saved set named `__proto__` reported success while storing nothing.
* Fix: `registerTool()` now refuses an id that cannot be used in a selector, instead of throwing.
* Fix: the toolbar's flyouts and settings panel could open behind the editor's side panels, including behind Document Overview in the default left position.
* Fix: a floating toolbar could be dropped underneath the publish bar at the bottom of the editor.
* The toolbar now steps aside for modal dialogs, so it never covers the media library or Preferences.

## 0.1.0

* Initial release: rail chrome, armed-tool insertion, quick slots, provider registration API.
