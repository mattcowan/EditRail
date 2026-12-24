/**
 * EditRail — NVDA journeys (Guidepup + headed Firefox).
 *
 * Each test is one screen-reader journey through a core surface. The
 * speech log is the deliverable (tests/e2e-sr/logs/<journey>.json); the
 * assertions marked (SR-n) encode findings and are allowed to fail.
 *
 * Rules (see helpers.js): build state with Playwright, act through
 * `nvda.press` so the announcement is captured, read back the product
 * state with wp.data. Run with `npm run test:sr`; do not touch the
 * keyboard while it runs.
 */
const { nvdaTest } = require('@guidepup/playwright');
const { expect } = require('@playwright/test');
const { nvda: guidepupNvda, WindowsKeyCodes, WindowsModifiers } = require('@guidepup/guidepup');
const h = require('./helpers');

/**
 * nvdaTest with the options of these journeys, and with NVDA stopped before
 * each one.
 *
 * Guidepup's stop() clears its "started" flag only after its last step. When
 * an earlier step throws, the nvda fixture hides that, and the next journey
 * failed on "NVDA is already running" before it opened a page (2026-12-23).
 * A second stop() finishes the job. When NVDA is stopped already, stop()
 * throws at once, and that is the usual case here.
 *
 * Change the options here, not with test.use(): that replaces the function
 * below, and the stop() goes with it.
 */
const test = nvdaTest.extend({
  // The nvda fixture asks for these options before it starts NVDA.
  nvdaStartOptions: async ({}, use) => { // eslint-disable-line no-empty-pattern
    await guidepupNvda.stop().catch(() => {});
    await use({ capture: true });
  },
});

const RAIL = '#toolrail-rail';
const SETTINGS = '#toolrail-region [role="dialog"][aria-labelledby="toolrail-settings-title"]';
const HELP = '#toolrail-region [role="dialog"][aria-labelledby="toolrail-help-title"]';
const OVERVIEW = '#toolrail-overview';

// The four default pins, and the server-confirmed reset, shared with the
// e2e suite (tests/e2e/prefs-account.js).
const { BASELINE, setRailScope } = require('../e2e/prefs-account');


/**
 * What NVDA said for ONE command: the log entries added since before it.
 * `lastSpokenPhrase()` returns the last entry of the accumulated log, so a
 * silent step would hand back the previous step's phrase and an assertion
 * could go green on silence (review 2026-09-13, finding 2). Returns '' for
 * a silent step.
 */
async function spokenSince(nvda, before) {
  const log = await nvda.spokenPhraseLog();
  return log.slice(before).filter(Boolean).join(' ');
}

/** NVDA+Tab: report the current focus (captures what the user would hear after a Playwright-driven change). */
async function reportFocus(nvda) {
  const before = (await nvda.spokenPhraseLog()).length;
  await nvda.perform(nvda.keyboardCommands.reportCurrentFocus);
  await h.delay(400);
  return spokenSince(nvda, before);
}

async function press(nvda, key, wait = 600) {
  const before = (await nvda.spokenPhraseLog()).length;
  await nvda.press(key);
  await h.delay(wait);
  return spokenSince(nvda, before);
}

/**
 * Enter on the focused rail button through NVDA, retried once after a
 * mode toggle: in browse mode NVDA's Enter goes to its own caret, not the
 * DOM focus Playwright just set, so the first press can open nothing
 * (run 3, 2026-09-11: all three dialog journeys failed at this step).
 */
async function activateFocused(page, nvda, openSelector, wait) {
  const phrases = [];
  for (let i = 0; i < 3; i++) {
    phrases.push(await press(nvda, 'Enter', wait || 1200));
    if (await page.locator(openSelector).count()) return { phrase: phrases[phrases.length - 1], attempts: i + 1, phrases };
    await nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
    await h.delay(400);
  }
  return { phrase: phrases[phrases.length - 1], attempts: 3, phrases, failed: true };
}

async function open(page) {
  await h.openNewPost(page);
  // Every journey starts from the four default pins, confirmed on the
  // server; the developer's own settings come back in global-teardown.js.
  if (await setRailScope(page, BASELINE)) {
    await page.reload();
  }
  await page.waitForSelector(RAIL, { timeout: 30000 });
  // The reload above makes a new canvas document (#155).
  await h.waitForCanvas(page);
}

test.describe('EditRail with NVDA', () => {
  test.afterEach(async ({ page }, testInfo) => {
    // The journeys run against a REAL account and site, so a failed
    // cleanup is reported, never swallowed (review 2026-09-13, finding 6).
    // Reported, not thrown: a teardown throw would hide the journey's own
    // result.
    // The account's rail settings are restored once, in global-teardown.js.
    const deleted = await h.deleteCurrentPost(page);
    if (!deleted) {
      const note = `[editrail test:sr] cleanup after "${testInfo.title}": post NOT deleted`;
      console.warn(note);
      testInfo.annotations.push({ type: 'cleanup', description: note });
    }
  });

  test('toolbar: arrow through tools, arm by Enter, insert, disarm', async ({ page, nvda }) => {
    await open(page);
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};

    await page.locator(`${RAIL} [data-tool="select"]`).focus();
    await h.delay(400);
    log.focusSelect = await reportFocus(nvda);

    // What ArrowDown does BEFORE any mode switch (NVDA defaults to browse mode on a web page).
    log.arrowInDefaultMode = await press(nvda, 'ArrowDown');
    log.focusAfterArrowDefault = await h.describeFocus(page);

    // Make sure focus mode is on, then arrow along the rail.
    await page.locator(`${RAIL} [data-tool="select"]`).focus();
    await h.delay(300);
    log.modeToggle = await h.ensureFocusMode(nvda, async () => {
      await nvda.press('ArrowDown'); await h.delay(300);
      // Read the DOM directly: the rail moves focus to another tool button
      // only when the key reached the widget (that is, in focus mode).
      return page.evaluate(() => {
        const a = document.activeElement;
        return !!(a && a.dataset && a.dataset.tool && a.dataset.tool !== 'select');
      });
    });
    await page.locator(`${RAIL} [data-tool="select"]`).focus();
    await h.delay(300);
    log.arrows = [];
    for (let i = 0; i < 6; i++) {
      const phrase = await press(nvda, 'ArrowDown', 700);
      const f = await h.describeFocus(page);
      log.arrows.push({ phrase, tool: f && f.tool });
    }
    log.home = await press(nvda, 'Home');
    log.end = await press(nvda, 'End');

    // Arm Paragraph by keyboard.
    await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).focus();
    await h.delay(300);
    log.enterOnParagraph = await press(nvda, 'Enter', 900);
    log.pressedAfterEnter = await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).getAttribute('aria-pressed');

    // Escape with focus still on the rail: does it disarm? (help text says "at any time")
    log.escapeOnRail = await press(nvda, 'Escape', 700);
    log.pressedAfterEscape = await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).getAttribute('aria-pressed');
    // SR-2: which rail buttons are Tab stops after the disarm? One is the
    // roving-tabindex contract; two would explain a Tab that stays on the rail.
    log.railTabStopsAfterEscape = await page.evaluate((sel) => Array.from(document.querySelectorAll(sel + ' [data-tool]')).filter((b) => b.tabIndex === 0).map((b) => b.dataset.tool), RAIL);

    // Tab away from the rail while armed: where does focus go, what is said.
    log.tabAway = await press(nvda, 'Tab', 900);
    log.focusAfterTab = await h.describeFocus(page);
    log.canvasFocusAfterTab = await h.describeCanvasFocus(page);

    // SR-2 re-check (2026-09-22). NVDA uses the first Escape to leave focus
    // mode, so the Tab above may have run in BROWSE mode, where NVDA moves
    // its own cursor over programmatically focusable elements. Force focus
    // mode, put focus back on the same button, and Tab again: in focus mode
    // the key goes to the browser, which should leave the rail in one stop.
    await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).focus();
    await h.delay(300);
    log.sr2ModeToggle = await h.ensureFocusMode(nvda, async () => {
      await nvda.press('ArrowDown'); await h.delay(300);
      return page.evaluate(() => {
        const a = document.activeElement;
        return !!(a && a.dataset && a.dataset.tool && a.dataset.tool !== 'pin:core/paragraph');
      });
    });
    await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).focus();
    await h.delay(300);
    log.sr2TabStopsBeforeTab = await page.evaluate((sel) => Array.from(document.querySelectorAll(sel + ' [data-tool]')).filter((b) => b.tabIndex === 0).map((b) => b.dataset.tool), RAIL);
    log.sr2TabInFocusMode = await press(nvda, 'Tab', 900);
    log.sr2FocusAfterTab = await h.describeFocus(page);
    log.sr2CanvasFocusAfterTab = await h.describeCanvasFocus(page);

    // Insert with a real click (Playwright) and report what NVDA then announces for the focus.
    await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).focus();
    await h.delay(200);
    if (log.pressedAfterEscape !== 'true') { await page.keyboard.press('Enter'); await h.delay(300); }
    await h.clickBelowContent(page);
    await h.delay(1200);
    log.blocksAfterInsert = await page.evaluate(() => wp.data.select('core/block-editor').getBlocks().map((b) => b.name));
    log.focusAfterInsert = await reportFocus(nvda);
    log.pressedAfterInsert = await page.locator(`${RAIL} [data-tool="pin:core/paragraph"]`).getAttribute('aria-pressed');
    log.liveRegionAfterInsert = await page.evaluate(() => Array.from(document.querySelectorAll('#a11y-speak-polite, #a11y-speak-assertive')).map((e) => e.textContent.trim()).filter(Boolean));

    const spoken = await h.saveSpeechLog(nvda, 'toolbar', { focusTitles, ...log });

    expect(log.blocksAfterInsert).toEqual(['core/paragraph']);
    expect(log.arrows.filter((a) => a.phrase).length, 'arrowing should announce each tool').toBeGreaterThan(3);
    expect(log.enterOnParagraph, '(SR-1) arming should be announced as pressed').toMatch(/pressed/i);
    expect(log.pressedAfterEscape, '(SR-2) Escape on the rail should disarm (help: "at any time")').toBe('false');
    expect(h.spoke(spoken, /./)).toBe(true);
  });

  test('settings dialog: open, Tab forward until it closes, Shift+Tab back through every control, pin, save a set', async ({ page, nvda }) => {
    await open(page);
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};
    await page.locator(`${RAIL} [data-tool="settings"]`).focus();
    await h.delay(300);
    log.openAttempt = await activateFocused(page, nvda, SETTINGS, 1200); log.openPhrase = log.openAttempt.phrase;
    await page.waitForSelector(SETTINGS, { timeout: 5000 });
    log.focusAtOpen = await h.describeFocus(page);

    // Forward walk from the opening focus: how many Tabs until the dialog closes?
    log.forward = [];
    // 16, not 12: the Saved sets button checkbox (#93) added a stop, and
    // 12 Tabs then ended with the dialog still open (NVDA run 2026-11-08).
    for (let i = 0; i < 16; i++) {
      const phrase = await press(nvda, 'Tab', 700);
      const el = await h.describeFocus(page);
      const openNow = (await page.locator(SETTINGS).count()) > 0;
      log.forward.push({ phrase, el: el && (el.ariaLabel || el.labelText || el.text || el.tag), inside: openNow && await h.focusInside(page, SETTINGS), dialogOpen: openNow });
      if (!openNow) break;
    }
    log.focusAfterForwardClose = await h.describeFocus(page);
    log.canvasFocusAfterForwardClose = await h.describeCanvasFocus(page);

    // Reopen, then Shift+Tab backwards through the controls above the search field.
    // Only when the forward walk closed it: Enter on the gear toggles an
    // open dialog shut. Through activateFocused, because in browse mode a
    // single Enter can go to NVDA's caret and open nothing (NVDA run
    // 2026-11-08 failed here with the gear focused and no dialog).
    if (!(await page.locator(SETTINGS).count())) {
      await page.locator(`${RAIL} [data-tool="settings"]`).focus();
      await h.delay(300);
      log.reopenForBackward = await activateFocused(page, nvda, SETTINGS, 1000);
    }
    await page.waitForSelector(SETTINGS, { timeout: 5000 });
    log.backward = [];
    for (let i = 0; i < 32; i++) {
      const before = (await nvda.spokenPhraseLog()).length;
      await nvda.perform({ keyCode: [WindowsKeyCodes.Tab], modifiers: [WindowsModifiers.Shift] });
      await h.delay(650);
      const phrase = await spokenSince(nvda, before);
      const el = await h.describeFocus(page);
      const openNow = (await page.locator(SETTINGS).count()) > 0;
      log.backward.push({ phrase, el: el && (el.ariaLabel || el.labelText || el.text || el.tag), type: el && el.type, dialogOpen: openNow });
      if (!openNow) break;
    }

    // The backward walk can leave the dialog past Close (it closes when
    // focus leaves); reopen before the pin step.
    if (!(await page.locator(SETTINGS).count())) {
      await page.locator(`${RAIL} [data-tool="settings"]`).focus();
      await h.delay(300);
      log.reopenForPin = await activateFocused(page, nvda, SETTINGS, 1000);
      await page.waitForSelector(SETTINGS, { timeout: 5000 });
    }

    // Pin a block through the search: type, Tab to the first result, Enter.
    await page.locator('#toolrail-settings-search').focus();
    await h.delay(300);
    await nvda.type('quote');
    await h.delay(900);
    log.typedSearch = await nvda.lastSpokenPhrase();
    log.tabToResult = await press(nvda, 'Tab', 700);
    log.pinResult = await press(nvda, 'Enter', 1200);
    log.focusAfterPin = await h.describeFocus(page);
    log.railAfterPin = await page.evaluate(() => Array.from(document.querySelectorAll('#toolrail-rail [data-tool^="pin:"]')).map((b) => b.dataset.tool));

    // Unpin it again from its row.
    const unpin = page.locator(`${SETTINGS} button[aria-label^="Unpin"]`).last();
    log.unpinLabel = await unpin.getAttribute('aria-label');
    await unpin.focus();
    await h.delay(300);
    log.unpin = await press(nvda, 'Enter', 1200);
    log.focusAfterUnpin = await h.describeFocus(page);

    // Save a set: type a name, Tab to Save set, Enter.
    await page.locator('#toolrail-settings-setname').focus();
    await h.delay(300);
    await nvda.type('NVDA set');
    await h.delay(600);
    log.tabToSave = await press(nvda, 'Tab', 700);
    log.saveSet = await press(nvda, 'Enter', 1200);
    log.setsAfterSave = await page.evaluate((sel) => Array.from(document.querySelectorAll(sel + ' button[aria-label^="Load the set"]')).map((b) => b.getAttribute('aria-label')), SETTINGS);
    const del = page.locator(`${SETTINGS} button[aria-label="Delete the set NVDA set"]`);
    if (await del.count()) { await del.focus(); await h.delay(300); log.deleteSet = await press(nvda, 'Enter', 1200); log.focusAfterDelete = await h.describeFocus(page); }

    const close = await h.closeModalWithEscape(page, nvda, SETTINGS);
    log.close = close;
    log.focusAfterClose = await h.describeFocus(page);
    const spoken = await h.saveSpeechLog(nvda, 'settings', { focusTitles, ...log });

    expect(log.openPhrase, 'opening should announce a dialog').toMatch(/dialog/i);
    expect(log.railAfterPin.length, 'the pin should land on the rail').toBe(5);
    expect(log.pinResult, '(SR-3) pinning should announce the outcome').toMatch(/pinned|added|toolbar/i);
    expect(log.saveSet, '(SR-4) saving a set should announce the outcome').toMatch(/saved|set/i);
    expect(log.forward.length, '(SR-5) forward Tab from the opening focus should not leave the dialog within a handful of stops').toBeGreaterThan(10);
    expect(close.closed).toBe(true);
    expect(h.spoke(spoken, /./)).toBe(true);
  });

  test('section overview: open, walk, pick, move, close', async ({ page, nvda }) => {
    await open(page);
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};
    await page.evaluate(() => wp.data.dispatch('core/block-editor').resetBlocks([
      wp.blocks.createBlock('core/group', {}, [wp.blocks.createBlock('core/heading', { content: 'Inside A' })]),
      wp.blocks.createBlock('core/heading', { content: 'Second' }),
      wp.blocks.createBlock('core/paragraph', { content: 'Third paragraph' }),
      wp.blocks.createBlock('core/image'),
    ]));
    // The overview measures the blocks on the canvas (#155).
    await h.waitForCanvas(page);
    await page.locator(`${RAIL} [data-tool="overview"]`).focus();
    await h.delay(300);
    log.openAttempt = await activateFocused(page, nvda, `${OVERVIEW} .toolrail-ov-box`, 1500); log.openPhrase = log.openAttempt.phrase;
    await page.waitForSelector(`${OVERVIEW} .toolrail-ov-box`, { timeout: 8000 });
    log.focusAtOpen = await h.describeFocus(page);
    // One Tab per remaining section, no further: the section buttons are
    // the last focusable things in the document, so one more Tab leaves
    // the page for the browser chrome (SR-3, run 4) and every later
    // keystroke lands there.
    const boxCount = await page.locator(`${OVERVIEW} .toolrail-ov-box`).count();
    log.tabs = [];
    for (let i = 0; i < boxCount - 1; i++) {
      const phrase = await press(nvda, 'Tab', 700);
      const el = await h.describeFocus(page);
      log.tabs.push({ phrase, el: el && (el.ariaLabel || el.text || el.tag), inOverview: await h.focusInside(page, OVERVIEW) });
    }
    const pick = page.locator(`${OVERVIEW} .toolrail-ov-box [data-ov-action="pick"]`).first();
    await pick.focus();
    await h.delay(300);
    log.pickFocus = await reportFocus(nvda);
    log.pick = await press(nvda, 'Enter', 1200);
    log.controlsAfterPick = await page.evaluate((sel) => { const c = document.querySelector(sel + ' .toolrail-ov-controls:not([hidden])'); return c ? Array.from(c.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') || b.textContent.trim()) : null; }, OVERVIEW);
    log.tabAfterPick = await press(nvda, 'Tab', 700);
    log.focusAfterTabPick = await h.describeFocus(page);
    const down = page.locator(`${OVERVIEW} .toolrail-ov-controls:not([hidden]) button[aria-label*="down" i]`).first();
    if (await down.count()) {
      await down.focus();
      await h.delay(300);
      log.moveDown = await press(nvda, 'Enter', 1500);
      log.orderAfterMove = await page.evaluate(() => wp.data.select('core/block-editor').getBlocks().map((b) => b.name));
      log.focusAfterMove = await h.describeFocus(page);
    }
    log.escape = await press(nvda, 'Escape', 1500);
    log.overviewOpenAfterEscape = await page.locator(OVERVIEW).count();
    log.focusAfterEscape = await h.describeFocus(page);
    log.canvasFocusAfterEscape = await h.describeCanvasFocus(page);
    log.reportAfterEscape = await reportFocus(nvda);
    const spoken = await h.saveSpeechLog(nvda, 'overview', { focusTitles, ...log });

    expect(log.openPhrase, 'opening should announce the overview').toMatch(/overview/i);
    expect(log.pick, 'picking a box should announce something').toBeTruthy();
    expect(log.orderAfterMove).toEqual(['core/heading', 'core/group', 'core/paragraph', 'core/image']);
    expect(log.overviewOpenAfterEscape).toBe(0);
    expect(h.spoke(spoken, /./)).toBe(true);
  });

  test('section overview (#119): Ctrl+Enter adds and removes a box, and each change is announced', async ({ page, nvda }) => {
    await open(page);
    await page.evaluate(() => wp.data.dispatch('core/block-editor').resetBlocks(
      ['P-A', 'P-B', 'P-C', 'P-D'].map((content) => wp.blocks.createBlock('core/paragraph', { content }))
    ));
    await h.waitForCanvas(page);
    await page.locator(`${RAIL} [data-tool="overview"]`).click();
    await page.waitForSelector(`${OVERVIEW} .toolrail-ov-box`, { timeout: 8000 });
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};
    const picks = page.locator(`${OVERVIEW} .toolrail-ov-box [data-ov-action="pick"]`);
    const selectedCount = () => page.locator(`${OVERVIEW} .toolrail-ov-box.is-selected`).count();

    await picks.nth(0).focus();
    await h.delay(300);
    log.focusFirst = await reportFocus(nvda);
    // Focus mode, so Ctrl+Enter reaches the button and not NVDA's caret.
    log.modeToggle = await h.ensureFocusMode(nvda, async () => {
      await nvda.press('Control+Enter'); await h.delay(600);
      return (await selectedCount()) > 0;
    });
    if (!(await selectedCount())) {
      await picks.nth(0).focus(); await h.delay(300);
      log.firstToggle = await press(nvda, 'Control+Enter', 1200);
    } else {
      log.firstToggle = await nvda.lastSpokenPhrase();
    }
    log.countAfterFirst = await selectedCount();
    log.focusAfterFirst = await h.describeFocus(page);

    // A box that does not touch the first one.
    await picks.nth(2).focus();
    await h.delay(300);
    log.secondToggle = await press(nvda, 'Control+Enter', 1200);
    log.countAfterSecond = await selectedCount();
    log.removeToggle = await press(nvda, 'Control+Enter', 1200);
    log.countAfterRemove = await selectedCount();
    log.liveRegion = await page.evaluate(() => (document.getElementById('a11y-speak-polite') || {}).textContent || '');
    const spoken = await h.saveSpeechLog(nvda, 'overview-ctrl-enter', { focusTitles, ...log });

    expect(log.countAfterFirst, 'Ctrl+Enter selects the first box').toBe(1);
    expect(log.countAfterSecond, 'Ctrl+Enter adds a box that does not touch it').toBe(2);
    expect(log.countAfterRemove, 'Ctrl+Enter on a selected box removes it').toBe(1);
    expect(h.spoke(spoken, /2 blocks selected/i), 'the second toggle is heard').toBe(true);
    // The removal's own phrase: the first toggle also says "1 block
    // selected", so a match anywhere in the log would pass on silence.
    expect(log.removeToggle, 'the removal is heard').toMatch(/1 block selected/i);
  });

  test('help panel: open, read, close', async ({ page, nvda }) => {
    await open(page);
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};
    await page.locator(`${RAIL} [data-tool="help"]`).focus();
    await h.delay(300);
    log.openAttempt = await activateFocused(page, nvda, HELP, 1500); log.openPhrase = log.openAttempt.phrase;
    await page.waitForSelector(HELP, { timeout: 5000 });
    log.focusAtOpen = await h.describeFocus(page);
    log.tab1 = await press(nvda, 'Tab', 700);
    log.focusAfterTab1 = await h.describeFocus(page);
    // Browse-mode reading: next heading (H) a few times.
    log.headings = [];
    for (let i = 0; i < 4; i++) log.headings.push(await press(nvda, 'h', 600));
    log.close = await h.closeModalWithEscape(page, nvda, HELP);
    log.focusAfterClose = await h.describeFocus(page);
    const spoken = await h.saveSpeechLog(nvda, 'help', { focusTitles, ...log });
    expect(log.openPhrase).toMatch(/help/i);
    expect(log.close.closed).toBe(true);
    expect(h.spoke(spoken, /./)).toBe(true);
  });

  test('extension flyout (Rulers and guides): ArrowRight opens a menu, items announce, Escape returns', async ({ page, nvda }) => {
    await open(page);
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};
    const parent = page.locator(`${RAIL} [data-tool="toolrail-guides"]`);
    test.skip(!(await parent.count()), 'the rulers-and-guides extension is not active');
    await parent.focus();
    await h.delay(300);
    log.modeToggle = await h.ensureFocusMode(nvda, async () => { await nvda.press('ArrowRight'); await h.delay(400); return (await page.locator('#toolrail-region [role="menu"]').count()) > 0; });
    if (!(await page.locator('#toolrail-region [role="menu"]').count())) {
      await parent.focus(); await h.delay(300);
      log.arrowRight = await press(nvda, 'ArrowRight', 900);
    } else {
      log.arrowRight = await nvda.lastSpokenPhrase();
    }
    log.menuOpen = await page.locator('#toolrail-region [role="menu"]').count();
    log.focusInMenu = await h.describeFocus(page);
    log.items = [];
    for (let i = 0; i < 4; i++) { log.items.push(await press(nvda, 'ArrowDown', 700)); }
    log.escape = await press(nvda, 'Escape', 700);
    log.focusAfterEscape = await h.describeFocus(page);
    log.menuAfterEscape = await page.locator('#toolrail-region [role="menu"]').count();
    const spoken = await h.saveSpeechLog(nvda, 'flyout-guides', { focusTitles, ...log });
    expect(log.menuOpen).toBe(1);
    expect(h.spoke(spoken, /menu/i)).toBe(true);
  });

  test('saved sets menu (#93, #94): ArrowRight opens it, sets and "Use for" items announce their state, Enter loads a set', async ({ page, nvda }) => {
    await open(page);
    // Two sets, built with Playwright before NVDA listens: "basic" (the
    // four default pins) and "with quote" (the toolbar now, so checked).
    for (const name of ['basic', 'with quote']) {
      if (name === 'with quote') {
        await page.evaluate(() => window.toolrail.pinBlock('core/quote'));
      }
      await page.locator(`${RAIL} [data-tool="settings"]`).click();
      await page.locator('#toolrail-settings-setname').fill(name);
      await page.locator('.toolrail-settings-saveset').click();
      await page.keyboard.press('Escape');
      await page.waitForSelector(SETTINGS, { state: 'detached', timeout: 5000 });
    }
    const MENU = '#toolrail-region [role="menu"][aria-label="Saved sets"]';
    const button = page.locator(`${RAIL} [data-tool="saved-sets"]`);
    // Posts use "with quote" (#94), so one "Use for" item is checked and
    // the other is not. That changes no pins now: a mapped set loads only
    // when the author opens a new item.
    await button.click();
    await page.locator(`${MENU} [role="menuitemcheckbox"]`, { hasText: 'Use for Posts' }).nth(1).click();
    await page.waitForSelector(MENU, { state: 'detached', timeout: 5000 });
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};
    await button.focus();
    await h.delay(300);
    log.focusButton = await reportFocus(nvda);
    log.modeToggle = await h.ensureFocusMode(nvda, async () => { await nvda.press('ArrowRight'); await h.delay(400); return (await page.locator(MENU).count()) > 0; });
    if (!(await page.locator(MENU).count())) {
      await button.focus(); await h.delay(300);
      log.arrowRight = await press(nvda, 'ArrowRight', 900);
    } else {
      log.arrowRight = await nvda.lastSpokenPhrase();
    }
    log.menuOpen = await page.locator(MENU).count();
    log.focusInMenu = await h.describeFocus(page);
    // From "basic": its "Use for Posts", "with quote", its "Use for
    // Posts", "Save the current tools…", and back to "basic".
    log.items = [];
    log.itemRoles = [];
    for (let i = 0; i < 5; i++) {
      log.items.push(await press(nvda, 'ArrowDown', 700));
      log.itemRoles.push((await h.describeFocus(page)).role);
    }
    log.focusBeforeEnter = await h.describeFocus(page);
    log.enter = await press(nvda, 'Enter', 1500);
    log.railAfterLoad = await page.evaluate(() => Array.from(document.querySelectorAll('#toolrail-rail [data-tool^="pin:"]')).map((b) => b.dataset.tool));
    log.focusAfterLoad = await h.describeFocus(page);
    log.liveRegionAfterLoad = await page.evaluate(() => Array.from(document.querySelectorAll('#a11y-speak-polite, #a11y-speak-assertive')).map((e) => e.textContent.trim()).filter(Boolean));
    const spoken = await h.saveSpeechLog(nvda, 'saved-sets-menu', { focusTitles, ...log });

    expect(log.menuOpen).toBe(1);
    expect(log.itemRoles, 'the menu order: a "Use for" item follows each set').toEqual([
      'menuitemcheckbox', 'menuitemradio', 'menuitemcheckbox', 'menuitem', 'menuitemradio',
    ]);
    // Each step's own speech, so a silent step cannot pass on the one
    // before it.
    expect(log.items[0], 'the "Use for" item of "basic" is heard, not checked').toMatch(/Use for Posts\W+basic\b.*\bnot checked/i);
    expect(log.items[2], 'the "Use for" item of "with quote" is heard, checked').toMatch(/Use for Posts\W+with quote\b.*(?<!not )\bchecked/i);
    expect(log.focusBeforeEnter && log.focusBeforeEnter.text, 'five ArrowDowns wrap back to the first set').toBe('basic');
    expect(log.railAfterLoad, 'Enter on "basic" loads it').not.toContain('pin:core/quote');
    expect(log.focusAfterLoad && log.focusAfterLoad.tool, 'focus returns to the rebuilt button').toBe('saved-sets');
    expect(h.spoke(spoken, /radio menu item, checked/i), 'a radio item announces its checked state').toBe(true);
    // The check mark is drawn in CSS with empty alternative text, so it is
    // not read into the item's name ("with quote check").
    expect(h.spoke(spoken, /\bcheck,/i), 'the check mark glyph is not spoken').toBe(false);
    // NVDA drops the quotation marks: it says `Loaded basic ..`.
    expect(h.spoke(spoken, /Loaded\W+basic/), 'the load is announced').toBe(true);
  });

  test('"Add to toolbar" (#128): the Toolbar select is heard first, a change is heard, and the pin message names the toolbar', async ({ page, nvda }) => {
    await open(page);
    // An extra toolbar with no pins, and one paragraph, built with
    // Playwright before NVDA listens.
    await page.evaluate(() => {
      wp.data.dispatch('core/preferences').set('toolrail', 'toolrail-toolbars', JSON.stringify({ version: 1, toolbars: [
        { id: 't1', name: 'Animation', dock: 'left', x: 40, y: 40, slots: [], wide: false, hidden: false },
      ] }));
      wp.data.dispatch('core/block-editor').resetBlocks([wp.blocks.createBlock('core/paragraph', { content: 'Pin me' })]);
    });
    await page.waitForSelector('#toolrail-region-t1', { timeout: 10000 });
    await h.waitForCanvas(page);
    await page.frameLocator('iframe[name="editor-canvas"]').locator('[data-type="core/paragraph"]').first().click();
    await page.keyboard.press('Escape');
    await page.locator('.block-editor-block-toolbar button[aria-label="Options"]').click();
    await page.locator('.components-menu-item__button, .components-menu-item__item', { hasText: 'Save as pattern and pin to toolbar' }).first().click();
    const DIALOG = '.toolrail-adddialog';
    const SELECT = '#toolrail-adddialog-toolbar';
    await page.waitForSelector(SELECT, { timeout: 5000 });
    const focusTitles = await h.focusBrowser(page, nvda);
    const log = {};

    log.focusAtOpen = await h.describeFocus(page);
    log.reportAtOpen = await reportFocus(nvda);
    // Focus mode, so ArrowDown changes the select and does not move
    // NVDA's browse cursor.
    // The probe keeps its own speech: when its ArrowDown is the one that
    // changes the select, that speech is what the change sounded like.
    let probeSpeech = '';
    log.modeToggle = await h.ensureFocusMode(nvda, async () => {
      const before = (await nvda.spokenPhraseLog()).length;
      await nvda.press('ArrowDown'); await h.delay(600);
      probeSpeech = await spokenSince(nvda, before);
      return (await page.locator(SELECT).inputValue()) === 't1';
    });
    if ((await page.locator(SELECT).inputValue()) !== 't1') {
      await page.locator(SELECT).focus(); await h.delay(300);
      log.arrowDown = await press(nvda, 'ArrowDown', 900);
    } else {
      log.arrowDown = probeSpeech;
    }
    log.valueAfterArrow = await page.locator(SELECT).inputValue();
    log.tab = await press(nvda, 'Tab', 900);
    log.focusAfterTab = await h.describeFocus(page);
    log.enter = await press(nvda, 'Enter', 1500);
    log.dialogOpenAfterPin = await page.locator(DIALOG).count();
    log.pinnedOnT1 = await page.locator('#toolrail-region-t1 [data-tool="pin:core/paragraph"]').count();
    log.liveRegion = await page.evaluate(() => (document.getElementById('a11y-speak-polite') || {}).textContent || '');
    const spoken = await h.saveSpeechLog(nvda, 'add-to-toolbar-choice', { focusTitles, ...log });

    expect(log.focusAtOpen && log.focusAtOpen.id, 'focus starts on the Toolbar select').toBe('toolrail-adddialog-toolbar');
    expect(log.reportAtOpen, 'the select is heard with its label and value').toMatch(/Toolbar.*Main toolbar|Main toolbar.*Toolbar/i);
    expect(log.valueAfterArrow).toBe('t1');
    // Only the ArrowDown's own speech: the full log also holds the pin
    // message, which names "Animation" even when the change was silent.
    expect(log.arrowDown, 'the new choice is heard when the select changes').toMatch(/Animation/);
    expect(log.focusAfterTab && (log.focusAfterTab.className || log.focusAfterTab.text || ''), 'Tab goes to the pin button').toMatch(/pintype|Pin the Paragraph/i);
    expect(log.dialogOpenAfterPin).toBe(0);
    expect(log.pinnedOnT1, 'the pin goes to the chosen toolbar').toBe(1);
    expect(h.spoke(spoken, /pinned to the Animation toolbar/i), 'the message names the toolbar').toBe(true);
  });
});
