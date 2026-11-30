/**
 * Shared helpers for the NVDA journeys.
 *
 * How Guidepup captures speech (read from @guidepup/guidepup NVDAClient):
 * a phrase is recorded ONLY around a Guidepup command (`nvda.press`,
 * `nvda.perform`, `nvda.click`, ...). Before each command it cancels current
 * speech, sends the keys, then collects what NVDA says until speech goes
 * quiet. Speech caused by a Playwright click or `page.keyboard` is never
 * logged. So the rules are:
 *  - Build editor state through wp.data with Playwright — nothing to hear
 *    there.
 *  - Every step whose announcement matters goes through `nvda.*`: focus the
 *    control with Playwright, then activate/navigate with `nvda.press`.
 *  - Start NVDA with `capture: true` (see the spec files) so the whole
 *    announcement is kept, not just its first chunk.
 */
const fs = require('fs');
const path = require('path');
const { WindowsKeyCodes, WindowsModifiers } = require('@guidepup/guidepup');

// Not under test-results: Playwright wipes that folder at the start of every run.
const LOG_DIR = path.resolve(__dirname, 'logs');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Open a fresh post in the block editor, dismiss the welcome guide, and
 * install the window.__qa helpers (see qa-helpers.js).
 */
async function openNewPost(page) {
  await page.goto('/wp-admin/post-new.php', { waitUntil: 'load' });
  await page.waitForSelector('iframe[name="editor-canvas"]', { timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    try {
      const prefs = wp.data.select('core/preferences');
      if (prefs.get('core/edit-post', 'welcomeGuide')) wp.data.dispatch('core/preferences').set('core/edit-post', 'welcomeGuide', false);
      if (prefs.get('core', 'welcomeGuide')) wp.data.dispatch('core/preferences').set('core', 'welcomeGuide', false);
    } catch (e) { /* preferences store shape differs by WP version */ }
  });
  await page.addScriptTag({ path: path.join(__dirname, 'qa-helpers.js') });
}

/**
 * The name Playwright's Firefox build puts at the end of its window titles.
 */
const TEST_BROWSER_NAME = 'Nightly';

/**
 * Letters and digits only, in lower case. NVDA can read a name in camel
 * case as two words ("EditRail" as "Edit Rail", "WordPress" as "Word
 * Press"), so window titles are compared in this form (#143).
 */
function compactName(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * The check for the window of the test browser that shows the test site,
 * as NVDA reads its title: the title holds the site name, read from the
 * site at run time, and ends with TEST_BROWSER_NAME. Another application
 * whose title says "WordPress" (a chat window, for example) does not pass
 * (#143). The page must be the editor (openNewPost()), because the site
 * name comes from wp.apiFetch.
 *
 * @return {Promise<{test: function(string): boolean, wanted: string}>}
 */
async function testWindowCheck(page) {
  const siteName = await page.evaluate(async () => {
    const root = await window.wp.apiFetch({ path: '/?_fields=name' });
    return (root && root.name) || '';
  });
  const site = compactName(siteName);
  const browser = compactName(TEST_BROWSER_NAME);
  if (!site) {
    // An empty name would match every window.
    throw new Error(`The test site has no name that NVDA can read (got ${JSON.stringify(siteName)}), so the browser window cannot be identified. Set a site title.`);
  }
  return {
    test: (title) => {
      const compact = compactName(title);
      return compact.endsWith(browser) && compact.includes(site);
    },
    wanted: `"${siteName}" in a title that ends with "${TEST_BROWSER_NAME}"`,
  };
}

/**
 * Bring the Firefox window to the front so NVDA's keystrokes land in it.
 *
 * Guidepup's own navigateToWebContent() does this too, but it also clicks
 * the page body (which has hung in headed Firefox) and presses Ctrl+Home.
 * This version only checks the window title through NVDA and Alt+Esc-cycles
 * applications until NVDA reads the title of the test browser's window
 * (testWindowCheck()).
 */
async function focusBrowser(page, nvda) {
  const wanted = await testWindowCheck(page);
  await page.bringToFront();
  await delay(300);
  const seen = [];
  let focused = false;
  for (let i = 0; i < 8; i++) {
    await nvda.perform(nvda.keyboardCommands.reportTitle);
    const title = await nvda.lastSpokenPhrase();
    seen.push(title);
    if (wanted.test(title)) {
      focused = true;
      break;
    }
    await nvda.perform({ keyCode: [WindowsKeyCodes.Escape], modifiers: [WindowsModifiers.Alt] }, { capture: false });
    await delay(500);
  }
  if (!focused) {
    // Never carry on: every later keystroke would land in whatever
    // application is in the foreground instead of the browser.
    throw new Error(`Could not bring Firefox to the front for NVDA. Wanted ${wanted.wanted}. Titles seen: ${JSON.stringify(seen)}`);
  }
  await nvda.clearSpokenPhraseLog();
  return seen;
}

/**
 * Make sure NVDA is in focus mode so arrow keys and Enter reach the widget
 * under test instead of moving NVDA's browse cursor.
 *
 * NVDA+Space toggles the mode and normally announces "focus mode" or "browse
 * mode" (unless the profile plays a sound instead, in which case the phrase
 * is empty). Strategy: toggle once; if NVDA says "browse mode" toggle again;
 * if it says nothing, `probe()` (a test-supplied check that the app reacted
 * to a key) decides whether to toggle once more. Returns the phrases heard.
 */
async function ensureFocusMode(nvda, probe) {
  const heard = [];
  await nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
  await delay(300);
  heard.push(await nvda.lastSpokenPhrase());
  if (/browse mode/i.test(heard[0])) {
    await nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
    await delay(300);
    heard.push(await nvda.lastSpokenPhrase());
  } else if (!/focus mode/i.test(heard[0]) && probe) {
    const reacted = await probe();
    if (!reacted) {
      await nvda.perform(nvda.keyboardCommands.toggleBetweenBrowseAndFocusMode);
      await delay(300);
      heard.push(await nvda.lastSpokenPhrase());
    }
  }
  return heard;
}

/**
 * Write the spoken-phrase log to tests/e2e-sr/logs/<name>.json and return
 * it. The logs are the real deliverable of these journeys: they show what a
 * screen-reader user actually hears, which is what the QA report quotes.
 */
async function saveSpeechLog(nvda, name, extra) {
  await delay(500);
  const log = await nvda.spokenPhraseLog();
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(LOG_DIR, `${name}.json`),
    JSON.stringify({ name, recordedAt: new Date().toISOString(), phrases: log, ...(extra || {}) }, null, 2)
  );
  return log;
}

/**
 * Click the canvas in the empty space below the title and the blocks,
 * measured at run time, the same as clickBelowContent() in
 * tests/e2e/helpers.js. A fixed point (y = 500) was off the content on a
 * new site with a short theme: it landed on <html>, and Playwright did not
 * click (#146).
 */
async function clickBelowContent(page) {
  const body = page.frameLocator('iframe[name="editor-canvas"]').locator('body');
  const y = await body.evaluate((el) => {
    let bottom = 0;
    el.querySelectorAll('.editor-post-title, .editor-post-title__input, .is-root-container > [data-block]')
      .forEach((node) => {
        bottom = Math.max(bottom, node.getBoundingClientRect().bottom);
      });
    // Body-relative, and inside the iframe's viewport, so no scroll moves
    // the measured edges before the click.
    const inBody = bottom - el.getBoundingClientRect().top + 80;
    return Math.min(inBody, el.ownerDocument.documentElement.clientHeight - 20);
  });
  await body.click({ position: { x: 300, y: Math.round(y) } });
}

/** Describe document.activeElement (tag, className, id, aria-label, data-tool, text). */
async function describeFocus(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a) return null;
    const labelEl = a.id ? document.querySelector('label[for="' + a.id + '"]') : null;
    return {
      tag: a.tagName,
      type: a.type || null,
      role: a.getAttribute('role'),
      id: a.id || null,
      className: String(a.className || ''),
      ariaLabel: a.getAttribute('aria-label'),
      labelText: labelEl ? labelEl.textContent.trim() : null,
      tool: (a.dataset && a.dataset.tool) || null,
      text: (a.textContent || '').trim().slice(0, 60),
    };
  });
}

/** Describe the focused element inside the editor canvas iframe, if any. */
async function describeCanvasFocus(page) {
  return page.evaluate(() => {
    const f = document.querySelector('iframe[name="editor-canvas"]');
    const a = f && f.contentDocument && f.contentDocument.activeElement;
    if (!a || a.tagName === 'BODY') return null;
    return { tag: a.tagName, className: String(a.className || '').slice(0, 80), contentEditable: a.getAttribute('contenteditable'), block: a.closest('[data-block]') ? a.closest('[data-block]').getAttribute('data-type') : null };
  });
}

/**
 * Close the open modal with Escape through NVDA. NVDA consumes the first
 * Escape when it uses it to leave focus mode, so a screen-reader user may need
 * two; openSelector tells us when the modal is really gone. Returns the
 * phrases heard and how many presses it took.
 */
async function closeModalWithEscape(page, nvda, openSelector) {
  const phrases = [];
  let closed = false;
  for (let i = 0; i < 2 && !closed; i++) {
    await nvda.press('Escape');
    await delay(700);
    phrases.push(await nvda.lastSpokenPhrase());
    closed = (await page.locator(openSelector).count()) === 0;
  }
  // Diagnostic fallback: a protocol-level Escape bypasses NVDA entirely. If
  // this one closes the modal, NVDA swallowed the real keystrokes; if it does
  // not, the modal itself ignores Escape in this focus state.
  let closedByProtocolKey = null;
  let focusBefore = null;
  if (!closed) {
    focusBefore = await describeFocus(page);
    await page.keyboard.press('Escape');
    await delay(700);
    closedByProtocolKey = (await page.locator(openSelector).count()) === 0;
  }
  return { closed, phrases, escapesNeeded: phrases.length, closedByProtocolKey, focusBefore };
}

/** True when any phrase in the log matches the pattern. */
function spoke(log, pattern) {
  return log.some((phrase) => pattern.test(phrase));
}

/** Delete the scratch draft the editor auto-created. Returns its ID, or false. */
async function deleteCurrentPost(page) {
  return page
    .evaluate(async () => (window.__qa ? window.__qa.deleteCurrentPost() : false))
    .catch(() => false);
}

/** True when document.activeElement is inside the element matched by selector. */
async function focusInside(page, selector) {
  return page.evaluate((sel) => { const m = document.querySelector(sel); return Boolean(m && m.contains(document.activeElement)); }, selector);
}

module.exports = {
  focusInside,
  delay,
  openNewPost,
  testWindowCheck,
  focusBrowser,
  clickBelowContent,
  ensureFocusMode,
  describeFocus,
  describeCanvasFocus,
  closeModalWithEscape,
  saveSpeechLog,
  spoke,
  deleteCurrentPost,
};
