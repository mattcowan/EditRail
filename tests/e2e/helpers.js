/**
 * EditRail — shared helpers for the client behavior specs (*.spec.js in
 * this folder). Each helper is here once; a helper that only one spec
 * file uses lives in that file.
 *
 * Everything runs on post-new.php and NEVER saves: armed insertion only
 * touches the unsaved editor state, so no sandbox seeding is needed and the
 * site's content is never written. (A sandbox post is for specs that
 * SAVE; these must not.)
 *
 * Requires the plugin ACTIVE on the target site (TOOLRAIL_URL).
 *
 * Every spec file takes `test` and `expect` from here, not from
 * @playwright/test (eslint.config.js enforces it): this `test` ends each
 * test only once the account holds the page's last preference save (#113,
 * waitForAccountSaves below).
 */
const base = require('@playwright/test');
const path = require('path');
// RAIL_PREF_KEYS: every rail preference this suite is allowed to write,
// in both stores. One list, in prefs-account.js (#104).
const { setRailScope, apiForPage, readPrefs, RAIL_PREF_KEYS, BASELINE } = require('./prefs-account');

const { expect } = base;

const AUTH = path.join(__dirname, '.auth', 'admin.json');

/*
 * The end of every test (#113).
 *
 * Core saves the `core/preferences` store to the account on a debounce
 * (prefs-account.js has the details): the first change goes at once, later
 * ones 2.5 s after that request finishes. A test could end with a save
 * still pending or in flight. The next test's openNewPost() resets the
 * account and confirms it, and a slow server could apply the old save
 * after that, so the next test started from the old test's state. On
 * 2026-10-10 a late save turned the sidebar width feature on in the next
 * test. Tests guarded it one at a time with waitForSavedPref(), and some
 * did not (#41, #108).
 *
 * So `test` below holds every test, after its body, until the account has
 * the page's last save. The signal is core's own local copy: on every
 * store change, the persistence layer (wp-includes/js/dist/
 * preferences-persistence.js, WordPress 7.1.3) writes the WHOLE store, with
 * a new `_modified` stamp, to localStorage key `WP_PREFERENCES_USER_<id>`,
 * then sends that same object to the account. The debounce always sends
 * the newest object last. So a save is pending or in flight exactly while
 * the account's `_modified` differs from the local copy's, and once they
 * match, the account's `toolrail` scope is the one the page last saved.
 * This relies on the server storing `_modified` as the page sent it. If a
 * later WordPress rewrites that stamp on save, every test that saves fails
 * here with the "did not hold the page's last preference save" error: the
 * check to change is the stamp comparison in waitForAccountSaves().
 *
 * Only a document that saved has something to wait for. An init script
 * notes each local copy's stamp when a document starts; a copy with the
 * same stamp at the end was not written by this document. That is what
 * keeps a reload safe: a reload cancels a trailing save, the new document
 * then loads the newer local copy, and the account never gets it. Nothing
 * is pending then, and waiting would never end. A test that saves nothing
 * costs one page.evaluate() per browser context and no REST request.
 * openNewPost() starts each test on BASELINE, which the rail's boot does
 * not rewrite, so a test that writes no preference itself saves nothing.
 * (Until that reset was changed, it emptied the account and every boot
 * re-seeded the default pins: 195 of 218 tests then waited about 2.3 s for
 * a save the test never made, 2026-11-13. resetRailPrefs() has the rest.)
 *
 * Limits: a page the test closed, or a document it left, cannot be asked,
 * so a save still in flight from it is not waited for. Two contexts that
 * both save to the account in one test can never both match its stamp.
 * No test does either at its end today.
 */

/** Core's local copy of the store, one per user (`WP_PREFERENCES_USER_<id>`). */
const LOCAL_PREFS_PREFIX = 'WP_PREFERENCES_USER_';

/** Where the init script keeps the stamps it noted when the document started. */
const STAMPS_AT_LOAD = '__editrailE2EPrefsStampsAtLoad';

/** How long a passed test waits for the account; the same as waitForSavedPref(). */
const SAVE_WAIT_MS = 20000;

/**
 * A test that did not pass waits less, and never fails here: its own error
 * is the one to read. It still waits, because a save it leaves pending can
 * change the next test's start state.
 */
const SAVE_WAIT_AFTER_FAILURE_MS = 8000;

/**
 * How long openNewPost() waits for the first load's save before the reset.
 * Shorter than SAVE_WAIT_MS because it runs inside the test's own 30 s: a
 * first-load save normally lands in about 2.5 s (core's debounce).
 */
const BOOT_SAVE_WAIT_MS = 8000;

/** How long to ask again when an open page does not answer (it is between documents). */
const UNANSWERED_MS = 2000;

/**
 * Init script (runs in the page before core's scripts): note the `_modified`
 * stamp of each local copy of the store as this document starts.
 *
 * @param {{prefix: string, slot: string}} names LOCAL_PREFS_PREFIX, STAMPS_AT_LOAD.
 */
function noteLocalPrefsStamps(names) {
  try {
    const stamps = {};
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.indexOf(names.prefix) === 0) {
        let stamp = null;
        try {
          stamp = JSON.parse(window.localStorage.getItem(key))._modified || null;
        } catch (e) {
          // An unreadable copy has no stamp.
        }
        stamps[key] = stamp;
      }
    }
    window[names.slot] = stamps;
  } catch (e) {
    // No storage in this document (about:blank, an opaque origin).
  }
}

/**
 * In the page: the local copies of the store that this document wrote, with
 * their stamp and `toolrail` scope. A page with no noted stamps (one from a
 * context without the init script) counts every copy it has.
 *
 * @param {{prefix: string, slot: string}} names LOCAL_PREFS_PREFIX, STAMPS_AT_LOAD.
 * @return {Array<{key: string, stamp: string, toolrail: Object}>}
 */
function localPrefsSavedHere(names) {
  const saved = [];
  try {
    const atLoad = window[names.slot] || {};
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || key.indexOf(names.prefix) !== 0) {
        continue;
      }
      let copy = null;
      try {
        copy = JSON.parse(window.localStorage.getItem(key));
      } catch (e) {
        // Unreadable: core cannot have sent it either.
      }
      const stamp = copy && typeof copy._modified === 'string' ? copy._modified : null;
      if (stamp !== null && stamp !== atLoad[key]) {
        saved.push({ key, stamp, toolrail: copy.toolrail || {} });
      }
    }
  } catch (e) {
    // No storage in this document: nothing it could have saved.
  }
  return saved;
}

/**
 * Whether two `toolrail` scopes hold the same keys and values. Values are
 * compared as JSON, because a test may store a non-string value; an empty
 * scope can come back from the server as [] (PHP's empty array).
 */
function sameScopeJSON(a, b) {
  const ka = Object.keys(a || {}).sort();
  const kb = Object.keys(b || {}).sort();
  return ka.length === kb.length
    && ka.every((k, i) => k === kb[i] && JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

/**
 * Wait until the account holds the last preference save of every open page
 * in `contexts` (#113; the reasoning is above `test`). A closed page, a page
 * that left the editor, and a page that saved nothing have nothing to wait
 * for. Pages of one context share one local copy, so a context is checked
 * once per pass.
 *
 * @param {import('@playwright/test').BrowserContext[]} contexts Contexts to check.
 * @param {number} timeoutMs How long to wait.
 * @return {Promise<{waitedMs: number, restReads: number, pending: Array, unanswered: boolean}>}
 *   `pending` is empty when every save has landed. `unanswered` is true
 *   when an open page never answered, so its saves could not be checked.
 */
async function waitForAccountSaves(contexts, timeoutMs) {
  const names = { prefix: LOCAL_PREFS_PREFIX, slot: STAMPS_AT_LOAD };
  const started = Date.now();
  const deadline = started + timeoutMs;
  // Each probe gets at most the time that is left. page.evaluate() and a
  // request have no timeout of their own, and this runs in a fixture's
  // teardown, which the test timeout does not cut off (@playwright/test
  // 1.64.1: a teardown ran to 39.7 s and passed under a 30 s test timeout):
  // a hung page held the wait past its deadline (PR #122 review).
  const bounded = (promise) => {
    let timer;
    const limit = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('probe timed out')), Math.max(1, deadline - Date.now()));
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
  };
  const apis = new Map();
  let restReads = 0;
  let pending = [];
  let lastWhole = null;
  for (;;) {
    pending = [];
    let unanswered = false;
    let readFailed = false;
    for (const context of contexts) {
      const pages = context.pages().filter((p) => !p.isClosed());
      let saved = null;
      let answered = false;
      for (const page of pages) {
        try {
          const copies = await bounded(page.evaluate(localPrefsSavedHere, names));
          answered = true;
          // A page with no storage (about:blank, an opaque origin) answers
          // with no copies. It must not stand for the editor page beside
          // it, so only a page that holds a changed copy ends the search
          // (PR #122 review).
          if (copies.length) {
            saved = { page, copies };
            break;
          }
        } catch (e) {
          // Closed or between documents: try the context's next page, then
          // the next pass.
        }
      }
      if (!saved) {
        // Open pages, and none answered: most likely one is between two
        // documents. Ask again for a short while. Pages that answered with
        // no changed copy have nothing to wait for.
        unanswered = unanswered || (pages.length > 0 && !answered);
        continue;
      }
      let prefs = null;
      let copiesNow = null;
      try {
        if (!apis.has(context)) {
          apis.set(context, await bounded(apiForPage(saved.page)));
        }
        prefs = await bounded(readPrefs(apis.get(context)));
        restReads += 1;
        // Read the local copies again: a store change during the account
        // read wrote a newer copy, and the account answer is then older
        // than the page's last save (PR #122 review).
        copiesNow = await bounded(saved.page.evaluate(localPrefsSavedHere, names));
      } catch (e) {
        // The page closed under us, or one read failed; the next pass
        // decides.
        readFailed = true;
      }
      const stampsNow = copiesNow ? JSON.stringify(copiesNow.map((c) => [c.key, c.stamp])) : null;
      const movedOn = stampsNow !== JSON.stringify(saved.copies.map((c) => [c.key, c.stamp]));
      saved.copies.forEach((copy) => {
        if (!prefs || movedOn || prefs._modified !== copy.stamp || !sameScopeJSON(prefs.toolrail, copy.toolrail)) {
          pending.push({ key: copy.key, local: copy.stamp, account: prefs ? prefs._modified : 'unread' });
        }
      });
    }
    // A page that does not answer for UNANSWERED_MS has no editor document
    // that could still save (a page that never loaded one, or one that
    // hangs; the test's own result reports that).
    const answered = !unanswered || Date.now() - started >= UNANSWERED_MS;
    // The deadline can cut the last pass short. A cut page read left
    // `pending` empty, so a save that never landed passed or failed by
    // chance (#162). What the last whole pass found stands instead.
    const whole = !unanswered && !readFailed;
    if (whole) {
      lastWhole = pending;
    }
    const late = Date.now() >= deadline;
    if (late || (!pending.length && answered)) {
      return { waitedMs: Date.now() - started, restReads, pending: late && lastWhole ? lastWhole : pending, unanswered };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * The suite's `test`: @playwright/test's, with the `context` fixture
 * wrapped. Wrapping `context` (not an auto fixture) means a test that never
 * opens a page (login-url-check.spec.js) starts no browser for this.
 *
 * Contexts the test opens itself (browser.newContext()) and leaves open are
 * checked too. They have no init script, so every local copy they hold
 * counts as saved by them.
 */
const test = base.test.extend({
  context: async ({ context }, use, testInfo) => {
    const browser = context.browser();
    const before = new Set(browser ? browser.contexts() : []);
    await context.addInitScript(noteLocalPrefsStamps, { prefix: LOCAL_PREFS_PREFIX, slot: STAMPS_AT_LOAD });

    await use(context);

    // A run that was stopped does not wait.
    if (testInfo.status === 'interrupted') {
      return;
    }
    // A test that timed out waits too, as a failed test does: the save it
    // left pending can change the next test's start state, and that test's
    // failure then looks unrelated (PR #122 review). A page that does not
    // answer costs UNANSWERED_MS at most.
    const passed = testInfo.status === 'passed';
    const opened = browser ? browser.contexts().filter((c) => c !== context && !before.has(c)) : [];
    const result = await waitForAccountSaves([context, ...opened], passed ? SAVE_WAIT_MS : SAVE_WAIT_AFTER_FAILURE_MS);
    if (passed && result.pending.length) {
      throw new Error(`The test ended, but after ${result.waitedMs} ms the account still did not hold the page's last preference save (#113): ${JSON.stringify(result.pending)}. A save that never lands, or a page that stopped answering, is an error; a slow server needs a longer SAVE_WAIT_MS in tests/e2e/helpers.js.`);
    }
  },
});

/**
 * Return the rail's stored state to a fresh-install baseline, in the page
 * currently loaded.
 *
 * Dock, pins and saved sets are per-user preferences — since the
 * account-persistence change they live in the core/preferences store
 * (synced to user meta), with localStorage as the migration source and
 * fallback. Reset BOTH, or a spec's changes leak into every later spec
 * through the shared admin account. The local `toolrail-*` keys are
 * removed; the account gets BASELINE (prefs-account.js): the DEFAULT
 * pinned slots (Group/Text/Heading/Image), which several tests rely on,
 * and both migration stamps.
 *
 * Why BASELINE and not an empty scope (#113): BASELINE is exactly what
 * boot() writes on an empty account (migrateSlots() seeds the four pins
 * and both stamps; nothing else is written at boot). The reset used to
 * empty the scope instead, so nearly every test booted on an empty
 * account, re-seeded, and made a preference save the end-of-test wait
 * (`test` above) then had to wait about 2.3 s for: 195 of 218 tests,
 * about 447 s of a full Chromium run (2026-11-13). On BASELINE a plain
 * boot saves nothing. A test that needs the empty account of a fresh
 * install passes `{ emptyAccount: true }`; the stamps go with the pins
 * then, because a stamp left set over a wiped pin list stops the one-time
 * slot migration, and the rail comes back empty instead of default. (The
 * local-to-account lift has no stamp of its own — it's a per-key check
 * against the account, safe to re-run.)
 *
 * The account is written on the SERVER and confirmed there
 * (prefs-account.js setRailScope), never through this page's store: the
 * caller reloads next, and a reload cancels the trailing half of core's
 * debounced save. The developer's own settings are not lost: auth.setup.js
 * saved them, and global-teardown.js restores them after the run.
 *
 * @param {import('@playwright/test').Page} page Page with the editor loaded.
 * @param {{emptyAccount?: boolean}} [opts] emptyAccount: remove every rail
 *   key from the account instead of writing BASELINE.
 * @return {Promise<boolean>} Whether anything was actually changed, in the
 *   account or in localStorage; the page must then be reloaded.
 */
async function resetRailPrefs(page, opts) {
  const localHad = await page.evaluate((keys) => {
    let had = false;
    keys.forEach((k) => {
      if (window.localStorage.getItem(k) !== null) {
        had = true;
      }
      window.localStorage.removeItem(k);
    });
    return had;
  }, RAIL_PREF_KEYS);
  // The account on the SERVER, confirmed, and the page's store left alone:
  // a store change here would schedule core's debounced save, and the
  // reload that follows would cancel its trailing half, leaving a partial
  // state in the account (prefs-account.js has the whole story).
  const serverHad = await setRailScope(page, opts && opts.emptyAccount ? {} : BASELINE);
  const coreCopyHad = await dropNewerCorePrefsCopy(page);
  return localHad || serverHad || coreCopyHad;
}

/**
 * Remove core's local copy of the store (LOCAL_PREFS_PREFIX) when it is
 * newer than the account, and say whether one was removed.
 *
 * Core boots from that copy instead of the account when its `_modified`
 * stamp is newer (preferences-persistence.js,
 * __unstableCreatePersistenceLayer). A reload inside core's 2.5 s save
 * delay leaves exactly that: the copy holds the dropped save, the account
 * does not. When the account already holds the start state, the reset
 * writes nothing, so without this a document booted from such a copy
 * counted as "nothing to do" and the test started from the dropped save
 * (shown with a second openNewPost() in one context, #113 follow-on,
 * 2026-11-16). Before the reset wrote BASELINE, it always wrote, and the
 * new stamp beat any copy. A new context has no copy, so this is one
 * page.evaluate() and no REST read for nearly every test.
 *
 * @param {import('@playwright/test').Page} page Page with the editor loaded.
 * @return {Promise<boolean>} True when a copy was removed (reload the page).
 */
async function dropNewerCorePrefsCopy(page) {
  const copies = await page.evaluate((prefix) => {
    const out = {};
    Object.keys(window.localStorage).forEach((key) => {
      if (key.indexOf(prefix) === 0) {
        let stamp = null;
        try {
          stamp = JSON.parse(window.localStorage.getItem(key))._modified || null;
        } catch (e) {
          // An unreadable copy: core cannot boot from it either.
        }
        out[key] = stamp;
      }
    });
    return out;
  }, LOCAL_PREFS_PREFIX);
  const keys = Object.keys(copies);
  if (!keys.length) {
    return false;
  }
  const accountAt = Date.parse((await readPrefs(await apiForPage(page)))._modified) || 0;
  const newer = keys.filter((key) => (Date.parse(copies[key]) || 0) > accountAt);
  if (!newer.length) {
    return false;
  }
  await page.evaluate((drop) => drop.forEach((key) => window.localStorage.removeItem(key)), newer);
  return true;
}

/*
 * The account is put back once per RUN, not per file: auth.setup.js saves
 * the developer's own rail settings right after login, and
 * global-teardown.js restores them after every test has finished, confirmed
 * against the server. The per-file teardown this replaces wrote a fixed
 * baseline through the page's store and trusted a 3 s wait before a reload.
 * Core's debounced save lost the trailing write on this slow site, so the
 * baseline never reached the database, and its "4 pins after reload" check
 * passed anyway because an empty account reseeds its pins on screen. It also
 * replaced the developer's own pins with the defaults (2026-09-24).
 */

/**
 * Close core's welcome guide when the account shows it. Call it once the
 * rail is up: the preferences store has then loaded.
 *
 * It waits for the guide only when the account will show it. Closing it
 * once saves that choice in the account, so on every later load a blind
 * 4 s wait found nothing: about 4 s on each of ~200 loads, close to half
 * of the CI run (measured on wp-env, 2026-10-14). WordPress 7.1 and 7.2
 * keep the guide in `core/edit-post` (edit-post.js); `core` is read too in
 * case a later release moves it.
 *
 * auth.setup.js turns the guide off for the run, but a later write of the
 * account can lose that choice, and the guide's overlay then takes every
 * click on the page (#183). Core closes the guide itself when another
 * dialog opens ("Choose a pattern"), so a guide that goes away here before
 * the click is not an error. A guide that stays open is.
 *
 * @param {import('@playwright/test').Page} page A page with the editor open.
 * @return {Promise<void>}
 */
async function closeWelcomeGuide(page) {
  const guideDue = await page.evaluate(() => {
    const prefs = window.wp.data.select('core/preferences');
    return prefs.get('core', 'welcomeGuide') === true || prefs.get('core/edit-post', 'welcomeGuide') === true;
  });
  if (!guideDue) {
    return;
  }
  const guide = page.locator('.edit-post-welcome-guide');
  try {
    await guide.waitFor({ state: 'visible', timeout: 4000 });
    await guide.locator('.components-modal__header button[aria-label="Close"]').click({ timeout: 4000 });
  } catch (e) {
    /* The guide did not come, or core closed it. The check below decides. */
  }
  await expect(guide).toHaveCount(0);
}

/**
 * Open a new post with the rail on its test start state (resetRailPrefs()).
 *
 * Each test has a new browser context, so the first load boots on the
 * account as the last test left it. The page is reloaded only when the
 * reset changed something; an account already at BASELINE is used as it
 * is, and its boot saves nothing.
 *
 * Before the reset, it waits for that first load's rail to boot and for
 * any save its boot made to land. On an account the boot migrates, the boot's save can
 * otherwise reach the server AFTER the reset has confirmed its write, and
 * the account then held the migrated state under a page that showed
 * BASELINE (reproduced 2026-11-16 with a pre-migration pin list). The old
 * empty reset hid this: the reloaded page always re-seeded and saved last.
 * On an account at BASELINE the boot saves nothing, so this costs one
 * page.evaluate() after the rail is up, which the test waits for anyway.
 *
 * It ends with core's settings sidebar open (openSettingsSidebar()), the
 * same as on a new account. WordPress keeps the open state in the account,
 * so without this a test started with the state that the test before it
 * left, and a test that measures the canvas got a different layout (#144).
 * A test that needs the sidebar closed closes it itself.
 *
 * @param {import('@playwright/test').Page} page A page of the test's context.
 * @param {{emptyAccount?: boolean}} [opts] Passed to resetRailPrefs():
 *   `{ emptyAccount: true }` starts from the empty account of a fresh
 *   install, so the rail's first-boot seed runs (and saves) in this test.
 * @return {Promise<void>}
 */
async function openNewPost(page, opts) {
  await page.goto('/wp-admin/post-new.php');

  // isReady() turns true once boot's own migrations have written (or found
  // nothing to write). A rail that never boots is reported by the
  // visibility check below, not here. So this wait is short: at 20 s it
  // and the 20 s visibility check together passed the 30 s test timeout,
  // and a rail that never booted failed as a plain test timeout, not as
  // "#toolrail-rail is not visible" (#113 review, 2026-11-16).
  await page.waitForFunction(() => !!(window.toolrail && window.toolrail.prefs && window.toolrail.prefs.isReady()), null, { timeout: 8000 })
    .catch(() => {});
  // BOOT_SAVE_WAIT_MS, not SAVE_WAIT_MS: this wait, the reset and the 20 s
  // visibility check below all run inside the test's 30 s, so a long wait
  // here would end a slow setup as a plain test timeout (PR #122 review).
  const boot = await waitForAccountSaves([page.context()], BOOT_SAVE_WAIT_MS);
  // A boot save that has not landed could reach the account after the
  // reset and replace it, and a page on BASELINE does not save again to put
  // that right. So setup stops here (PR #122 review).
  // A page that never answered could not be checked, so the reset is not
  // safe either (PR #122 review).
  if (boot.pending.length || boot.unanswered) {
    throw new Error(`openNewPost: after ${boot.waitedMs} ms the account still did not hold the first load's preference save, or the page stopped answering, so the reset would not be safe: ${JSON.stringify(boot.pending)}.`);
  }

  const hadState = await resetRailPrefs(page, opts);
  if (hadState) {
    await page.reload();
  }

  await expect(page.locator('#toolrail-rail')).toBeVisible({ timeout: 20000 });

  // The rail is up, so the stores have loaded.
  await closeWelcomeGuide(page);

  // Give the pattern catalog up to 4 s to arrive, then go on regardless.
  // Its first arrival rebuilds an open settings dialog once, by design,
  // which moves focus to its search field. The old 4 s guide wait gave it
  // that time; without any wait, a test that opened the dialog early saw
  // the rebuild (an idle-dialog check counted 68 mutations, 2026-10-14).
  // It usually lands in ~1.5 s. It is NOT a hard wait: the patterns
  // endpoint can call the WordPress.org pattern directory from the
  // server, and a stall there must not fail every test. Tests that need
  // the catalog call waitForPatternCatalog() themselves.
  await page.waitForFunction(() => {
    const sel = window.wp.data.select('core');
    return sel.hasFinishedResolution('getBlockPatterns', [])
      && sel.hasFinishedResolution('getEntityRecords', ['postType', 'wp_block', { per_page: -1, context: 'edit' }]);
  }, null, { timeout: 4000 }).catch(() => {});

  // Last, so that the test starts at the sidebar's full width (#144). On
  // an account where the sidebar is open, this costs one check.
  await openSettingsSidebar(page);
}

function canvas(page) {
  return page.frameLocator('iframe[name="editor-canvas"]');
}

/**
 * Wait until the canvas document shows the block list (#142). Call it in
 * a test before the first read of the canvas document, after any store
 * seed that the read needs to see.
 *
 * openNewPost() waits for the rail only, and the canvas iframe can load
 * later (#121). So a test that reads the canvas right after openNewPost()
 * can find no document, an empty body, or a seeded block that is not on
 * the canvas yet. This waits until the root block list is there and holds
 * every top-level block of the store. openNewPost() does not call it: a
 * test that does not use the canvas does not wait for it.
 *
 * It polls the same expression the tests read, the FIRST
 * `iframe[name="editor-canvas"]` and its contentDocument, not a frame
 * locator. A frame locator is strict and fails while two canvas iframes
 * exist, and it can pass on a different document than the one a later
 * page.evaluate() reads. A missing iframe or document is a "not yet", not
 * an error: an exception in an expect.poll callback ends the poll at once.
 *
 * `{ armed: true }` also waits until the rail has bound its handlers to
 * this document. Use it after a tool is armed, before a test dispatches
 * events on the canvas body itself. The editor can replace the iframe's
 * document after load. The rail binds the new document only from its
 * mount observer (bindCanvas, assets/editor-rail-tools.js). markCanvasArmed()
 * puts the `toolrail-armed` class on the BOUND document, so the class on
 * the current document shows that a dispatch on its body reaches the rail.
 * A block list alone does not show that.
 *
 * Without `armed` it reads only core's editor, so a test where the rail
 * never loads can use it too (script-loading.spec.js). On a canvas that is
 * already ready, the first poll passes, so a second call costs one
 * page.evaluate().
 *
 * @param {import('@playwright/test').Page} page   A page on the editor.
 * @param {{armed?: boolean}}                [opts] `{ armed: true }` when a tool is armed.
 * @return {Promise<void>}
 */
async function waitForCanvas(page, opts) {
  const armed = !!(opts && opts.armed);
  await expect.poll(() => page.evaluate((needArmed) => {
    const frame = document.querySelector('iframe[name="editor-canvas"]');
    const doc = frame && frame.contentDocument;
    if (!doc || !doc.documentElement) {
      return 'no canvas document';
    }
    if (!doc.querySelector('.is-root-container')) {
      return 'no block list in the canvas';
    }
    const ids = window.wp.data.select('core/block-editor').getBlockOrder('');
    const missing = ids.filter((id) => !doc.querySelector('[data-block="' + id + '"]')).length;
    if (missing) {
      return missing + ' of ' + ids.length + ' top-level blocks not in the canvas';
    }
    if (needArmed && !doc.documentElement.classList.contains('toolrail-armed')) {
      return 'the rail has not bound its handlers to the canvas document';
    }
    return 'ready';
  }, armed), { message: 'the canvas document is not ready (#142)', timeout: 20000 }).toBe('ready');
}

/**
 * Open core's settings sidebar when it is closed, and wait until it shows
 * at its full width. A closed sidebar opens on the Post tab. An open
 * sidebar stays on the tab it shows. WordPress keeps the open state in the
 * account (`isComplementaryAreaVisible` in the `core` preferences), so a
 * test that measures the sidebar or the canvas width cannot trust the
 * state that an earlier test left (#130). A new account has the sidebar
 * open, so this changes nothing on CI's fresh accounts. openNewPost()
 * calls it for every test (#144).
 *
 * Needs WordPress 6.6 or later: it reads and enables the `core` scope only.
 * WordPress 6.5 used `core/edit-post` (see sidebarStoreOpen() in
 * assets/editor-rail-core.js).
 *
 * @param {import('@playwright/test').Page} page A page of the test's context.
 * @return {Promise<void>}
 */
async function openSettingsSidebar(page) {
  await page.evaluate(() => {
    if (!window.wp.data.select('core/interface').getActiveComplementaryArea('core')) {
      window.wp.data.dispatch('core/interface').enableComplementaryArea('core', 'edit-post/document');
    }
  });
  await expect(page.locator('.interface-complementary-area')).toBeVisible();
  // Core animates the sidebar open; measure only at its full width.
  await expect.poll(() => page.evaluate(() => {
    const side = document.querySelector('.interface-interface-skeleton__sidebar');
    const area = document.querySelector('.interface-complementary-area');
    return !!side && !!area && Math.round(side.getBoundingClientRect().width) === area.offsetWidth;
  })).toBe(true);
}

/**
 * Click the canvas in the EMPTY space below everything already laid out
 * (title and blocks), measured live — never at a fixed pixel. Fixed
 * coordinates encode one theme's layout: y=400 was empty space under
 * one theme's title on the test site and landed ON the title/first
 * block under the default theme on wp-env (CI, 2026-08-28), where a
 * second click after an insert also hit the block just inserted.
 * `gap` is the distance below the lowest edge; `modifiers` pass through.
 *
 * It waits for the canvas first (#145). The frame locator below waits for
 * a body only, so on a canvas that is still loading it measured no blocks
 * and clicked too high. With a tool armed, the click IS the insert, which
 * only a canvas document the rail has bound can see (#83, #142), so it
 * waits with `{ armed: true }` and a caller does not need its own wait.
 * With Select active (no caller does this today) it takes the plain wait.
 * A caller that already waited pays two page.evaluate() calls.
 */
async function clickBelowContent(page, opts) {
  const gap = (opts && opts.gap) || 80;
  const armed = await page.evaluate(() => !!(window.toolrail && window.toolrail.getActiveTool && window.toolrail.getActiveTool() !== 'select'));
  await waitForCanvas(page, { armed });
  const y = await canvas(page).locator('body').evaluate((body, g) => {
    let bottom = 0;
    body
      .querySelectorAll('.editor-post-title, .editor-post-title__input, .is-root-container > [data-block]')
      .forEach((el) => {
        bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
      });
    // Body-relative, clamped inside the iframe's viewport so the click
    // never needs a scroll that would move the measured edges.
    const inBody = bottom - body.getBoundingClientRect().top + g;
    return Math.min(inBody, body.ownerDocument.documentElement.clientHeight - 20);
  }, gap);
  await canvas(page).locator('body').click({
    position: { x: 300, y: Math.round(y) },
    modifiers: (opts && opts.modifiers) || [],
  });
}

/** Read one rail preference from the core/preferences store (null = unset). */
/**
 * Wait until both pattern-catalog resolutions have finished. The rail
 * counts a pattern slot as missing only after this point (before it,
 * "not found" means "not fetched yet"), so a test that asserts a
 * missing count straight after openNewPost — which waits only for the
 * rail — would read 0 on a slow fetch (PR review 2026-09-03).
 */
async function waitForPatternCatalog(page) {
  await expect.poll(async () => page.evaluate(() => {
    const sel = window.wp.data.select('core');
    return sel.hasFinishedResolution('getBlockPatterns', [])
      && sel.hasFinishedResolution('getEntityRecords', ['postType', 'wp_block', { per_page: -1, context: 'edit' }]);
  }), { timeout: 15000 }).toBe(true);
}

/**
 * Wait until the SERVER copy of a rail key passes `check`.
 *
 * Replaces fixed waits before a reload or a second browser. Core saves
 * preferences on a debounce (the first change at once, later ones 2.5 s
 * after that request finishes), so how long a save takes depends on the
 * server and on what else the page saved before. A fixed 3 s wait passed
 * only while the old store-based reset happened to keep that debounce busy
 * (2026-09-24); see prefs-account.js.
 *
 * Use it only where a test needs the server copy before it goes on (a
 * reload, a second browser). The end of every test already waits for the
 * account (`test` above, #113).
 *
 * @param {import('@playwright/test').Page} page  A page on the test site.
 * @param {string}                          key   A toolrail preference key.
 * @param {function(?string): boolean}      check Passes on the saved value (null = absent).
 * @return {Promise<void>}
 */
async function waitForSavedPref(page, key, check) {
  const api = await apiForPage(page);
  await expect.poll(async () => {
    const scope = (await readPrefs(api)).toolrail || {};
    return check(scope[key] === undefined ? null : scope[key]);
  }, { timeout: 20000, message: 'server copy of ' + key }).toBe(true);
}

/** A saved toolrail-position value's dock, or null. */
function savedDock(value) {
  try {
    return value ? JSON.parse(value).dock : null;
  } catch (e) {
    return null;
  }
}

async function getPref(page, key) {
  return page.evaluate((k) => {
    const v = window.wp.data.select('core/preferences').get('toolrail', k);
    return v === undefined ? null : v;
  }, key);
}

async function blockNames(page) {
  return page.evaluate(() =>
    window.wp.data.select('core/block-editor').getBlocks().map((b) => b.name)
  );
}

/** Text of wp.a11y's polite live region (the rail's speak() writes there). */
async function politeText(page) {
  return page.evaluate(() => {
    const el = document.getElementById('a11y-speak-polite');
    return el ? el.textContent : '';
  });
}

/** Set a color input the way the native picker does: value + input +
    change. (Playwright's fill() refuses input[type=color].) */
async function setColor(page, id, value) {
  await page.evaluate(({ inputId, hex }) => {
    const input = document.getElementById(inputId);
    input.value = hex;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, { inputId: id, hex: value });
}

/** Seed a known document for the overview specs: two paragraphs around a
    group with two children. resetBlocks touches only unsaved editor
    state — nothing is ever saved (the suite's standing rule). */
async function seedOverviewBlocks(page) {
  await page.evaluate(() => {
    const { createBlock } = window.wp.blocks;
    window.wp.data.dispatch('core/block-editor').resetBlocks([
      createBlock('core/paragraph', { content: 'ALPHA' }),
      createBlock('core/group', {}, [
        createBlock('core/paragraph', { content: 'INNER-ONE' }),
        createBlock('core/heading', { content: 'INNER-TWO' }),
      ]),
      createBlock('core/paragraph', { content: 'OMEGA' }),
    ]);
  });
  await expect.poll(async () => (await blockNames(page)).length).toBe(3);
}

/**
 * Record, in each document of the page, every text that wp.a11y's live
 * regions get and every snackbar that appears (window.__e2eSaid; read it
 * with said()). A message the editor speaks while it loads can be
 * replaced in the live region by a later core message (seen in Firefox),
 * and a snackbar closes itself after 10 s, so the end state alone cannot
 * show it. A no-break space (speak() adds one to repeat a message) reads
 * as a space. Call it before the page loads the document to watch.
 *
 * @param {import('@playwright/test').Page} page A page of the test.
 * @return {Promise<void>}
 */
async function recordMessages(page) {
  await page.addInitScript(() => {
    window.__e2eSaid = [];
    const note = (text) => {
      const clean = (text || '').replace(/\u00a0/g, ' ').trim();
      if (clean) {
        window.__e2eSaid.push(clean);
      }
    };
    new MutationObserver((records) => {
      // One speak() is two changes to a region that holds text (it empties
      // the region, then writes), so a region counts once per batch.
      const regions = new Set();
      records.forEach((record) => {
        const target = record.target.nodeType === 3 ? record.target.parentElement : record.target;
        const region = target && target.closest ? target.closest('#a11y-speak-polite, #a11y-speak-assertive') : null;
        if (region && !regions.has(region)) {
          regions.add(region);
          note(region.textContent);
        }
        record.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) {
            return;
          }
          const bars = node.matches('.components-snackbar') ? [node] : node.querySelectorAll('.components-snackbar');
          bars.forEach((bar) => note('snackbar: ' + bar.textContent));
        });
      });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
}

/** What this document has said so far (recordMessages()). */
function said(page) {
  return page.evaluate(() => window.__e2eSaid || []);
}

/**
 * Open a new item of a post type ('post', 'page', …) with the rail up, on
 * the account as it is (no reset: call openNewPost() first for that).
 * Core's welcome guide is closed when it shows (closeWelcomeGuide()).
 *
 * Core offers starter patterns in a modal ("Choose a pattern") on a new
 * item when the theme has patterns for its post type. It takes focus,
 * which closes an open flyout, and covers the toolbar. It opens once the
 * block patterns have loaded, so for a page this waits for them, and then
 * closes the modal when it came, unless `keepChooser` is set. Closing it
 * changes no preference value (core writes back the default, true).
 *
 * On a slow machine the modal can come more than 3 s after the patterns.
 * The test then went on without it, and its overlay took the next click
 * (#183, seen in WebKit). So this asks the stores first whether core will
 * open it (the condition in StartPageOptions and useStartPatterns() in
 * core's editor package), and waits longer when it will.
 *
 * @param {import('@playwright/test').Page} page     A page of the test.
 * @param {string}                          postType The post type slug.
 * @param {{keepChooser?: boolean}}         [opts]   keepChooser: leave the
 *   modal open.
 * @return {Promise<{chooser: boolean}>} Whether the modal came.
 */
async function openNewItem(page, postType, opts) {
  await page.goto('/wp-admin/post-new.php' + (postType === 'post' ? '' : '?post_type=' + postType));
  await expect(page.locator('#toolrail-rail')).toBeVisible({ timeout: 20000 });
  await page.waitForFunction(() => window.toolrail.prefs.isReady());
  await closeWelcomeGuide(page);
  if (postType !== 'page') {
    return { chooser: false };
  }
  await page.waitForFunction(
    () => window.wp.data.select('core').hasFinishedResolution('getBlockPatterns', []),
    null,
    { timeout: 15000 }
  ).catch(() => {});
  const chooserDue = await page.evaluate((type) => {
    const { select } = window.wp.data;
    return select('core/preferences').get('core', 'enableChoosePatternModal') !== false
      && (select('core').getBlockPatterns() || []).some((pattern) =>
        (pattern.blockTypes || []).includes('core/post-content')
        && (!pattern.postTypes || pattern.postTypes.includes(type)));
  }, postType);
  const chooser = page.getByRole('dialog', { name: 'Choose a pattern' });
  try {
    await chooser.waitFor({ state: 'visible', timeout: chooserDue ? 15000 : 3000 });
  } catch (e) {
    return { chooser: false }; // No starter patterns on this site.
  }
  if (!(opts && opts.keepChooser)) {
    await chooser.getByRole('button', { name: 'Close' }).click();
    await expect(chooser).toHaveCount(0);
  }
  return { chooser: true };
}

/** Text of core's polite live region — what wp.a11y.speak() last said. */
const liveText = (page) => page.evaluate(() => {
  const el = document.getElementById('a11y-speak-polite');
  return el ? el.textContent.replace(/\u00a0/g, ' ').trim() : '';
});

module.exports = {
  test,
  expect,
  waitForAccountSaves,
  AUTH,
  openNewPost,
  canvas,
  waitForCanvas,
  openSettingsSidebar,
  clickBelowContent,
  waitForPatternCatalog,
  waitForSavedPref,
  savedDock,
  getPref,
  blockNames,
  politeText,
  setColor,
  seedOverviewBlocks,
  liveText,
  recordMessages,
  said,
  openNewItem,
};
