/**
 * EditRail — saved sets spec.
 *
 * Saved sets: the Saved sets button, and set files (import and export).
 *
 * Runs on post-new.php and NEVER saves a post; helpers.js has the rule.
 */
const path = require('path');
const {
  test, expect, AUTH, openNewPost, getPref, waitForSavedPref, liveText, recordMessages, said, openNewItem,
} = require('./helpers');
const { setRailScope, BASELINE } = require('./prefs-account');

test.use({ storageState: AUTH });

test.describe('saved-set import/export', () => {
  test('export downloads the set as JSON; import restores it, name-deduped', async ({ page }) => {
    await openNewPost(page);

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-setname').fill('travel kit');
    await page.locator('.toolrail-settings-saveset').click();

    const downloadPromise = page.waitForEvent('download');
    await page.locator('.toolrail-settings-setrow[data-config="travel kit"] .toolrail-settings-export').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('toolrail-set-travel-kit.json');

    const fs = require('fs');
    const tmp = path.join(__dirname, '.auth', 'exported-set.json');
    await download.saveAs(tmp);
    const payload = JSON.parse(fs.readFileSync(tmp, 'utf8'));
    fs.unlinkSync(tmp);
    expect(payload.format).toBe('toolrail-set');
    expect(payload.name).toBe('travel kit');
    expect(payload.blocks).toEqual(['core/group', 'core/paragraph', 'core/heading', 'core/image']);

    // Import the same payload back: the existing name gets a suffix
    // instead of silently overwriting.
    await page.locator('#toolrail-settings-import').setInputFiles({
      name: 'toolrail-set-travel-kit.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(payload)),
    });
    await expect(page.locator('.toolrail-settings-setrow[data-config="travel kit (2)"]')).toBeVisible();
    await expect(page.locator('#toolrail-settings-status')).toContainText('Imported "travel kit (2)" (4 blocks).');
  });

  test('a set with blocks this site does not register imports and loads gracefully', async ({ page }) => {
    await openNewPost(page);

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-import').setInputFiles({
      name: 'other-theme-set.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        format: 'toolrail-set',
        version: 1,
        name: 'other theme',
        blocks: ['core/quote', 'othertheme/fancy-hero', 'not a block name'],
      })),
    });

    // 1 kept-but-unavailable block, 1 invalid entry dropped, both said in text.
    const status = page.locator('#toolrail-settings-status');
    await expect(status).toContainText('Imported "other theme" (2 blocks).');
    await expect(status).toContainText('1 of them is not available on this site');
    await expect(status).toContainText('1 invalid entry was ignored');

    // Loading it: the unknown block is KEPT in storage but not rendered.
    await page.locator('.toolrail-settings-setrow[data-config="other theme"] .toolrail-settings-load').click();
    await expect(page.locator('#toolrail-rail [data-tool="pin:core/quote"]')).toBeVisible();
    await expect(page.locator('#toolrail-rail [data-tool="pin:othertheme/fancy-hero"]')).toHaveCount(0);
    expect(await getPref(page, 'toolrail-quick-slots')).toContain('othertheme/fancy-hero');
    await expect(status).toContainText('not available on this site');
  });

  test('a malformed file is refused with a message, not a throw', async ({ page }) => {
    await openNewPost(page);

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-import').setInputFiles({
      name: 'not-json.json',
      mimeType: 'application/json',
      buffer: Buffer.from('this is not json'),
    });
    await expect(page.locator('#toolrail-settings-status')).toContainText('not valid JSON');

    await page.locator('#toolrail-settings-import').setInputFiles({
      name: 'wrong-shape.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ hello: 'world' })),
    });
    await expect(page.locator('#toolrail-settings-status')).toContainText('expected JSON with a "blocks" array');
  });
});

test.describe('saved sets button (#93)', () => {
  /**
   * Save the rail's current pins as a set through Toolbar settings, then
   * close the dialog.
   */
  async function saveSet(page, name) {
    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-setname').fill(name);
    await page.locator('.toolrail-settings-saveset').click();
    await expect(page.locator(`.toolrail-settings-setrow[data-config="${name}"]`)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.toolrail-settings')).toHaveCount(0);
  }

  test('appears with the first saved set, and a press on a set loads it', async ({ page }) => {
    await openNewPost(page);
    const setsBtn = page.locator('#toolrail-rail [data-tool="saved-sets"]');
    await expect(setsBtn).toHaveCount(0);

    await saveSet(page, 'basic');
    await expect(setsBtn).toBeVisible();
    // First in the tail, before Help and Toolbar settings.
    expect(await page.locator('#toolrail-rail .toolrail-tail .toolrail-tool').evaluateAll(
      (nodes) => nodes.map((n) => n.dataset.tool)
    )).toEqual(['saved-sets', 'help', 'settings']);

    await page.evaluate(() => window.toolrail.pinBlock('core/quote'));
    await expect(page.locator('#toolrail-rail [data-tool="pin:core/quote"]')).toBeVisible();
    await saveSet(page, 'with quote');

    await setsBtn.click();
    const menu = page.locator('.toolrail-flyout[aria-label="Saved sets"]');
    await expect(menu).toBeVisible();
    await expect(setsBtn).toHaveAttribute('aria-expanded', 'true');
    // The set that matches the rail now is the one checked radio item.
    await expect(menu.locator('[role="menuitemradio"]')).toHaveCount(2);
    await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveText('with quote');
    await expect(menu.locator('[role="menuitem"]').last()).toContainText('Save the current tools as a set');

    await menu.locator('[role="menuitemradio"]', { hasText: 'basic' }).click();
    await expect(menu).toHaveCount(0);
    await expect(page.locator('#toolrail-rail [data-tool="pin:core/quote"]')).toHaveCount(0);
    expect(await getPref(page, 'toolrail-quick-slots')).not.toContain('core/quote');
    // Focus goes to the rebuilt button, not the page body.
    await expect(setsBtn).toBeFocused();
  });

  test('opens and loads by keyboard, and Escape returns to the button', async ({ page }) => {
    await openNewPost(page);
    await saveSet(page, 'basic');
    await page.evaluate(() => window.toolrail.pinBlock('core/quote'));
    await saveSet(page, 'with quote');

    const setsBtn = page.locator('#toolrail-rail [data-tool="saved-sets"]');
    await setsBtn.focus();
    // The default left dock is vertical: ArrowRight opens the menu.
    await page.keyboard.press('ArrowRight');
    const first = page.locator('.toolrail-flyout[aria-label="Saved sets"] .toolrail-flyout-item').first();
    await expect(first).toBeFocused();
    await expect(first).toHaveText('basic');

    await page.keyboard.press('Enter');
    await expect(page.locator('#toolrail-rail [data-tool="pin:core/quote"]')).toHaveCount(0);
    await expect(setsBtn).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.toolrail-flyout[aria-label="Saved sets"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.toolrail-flyout[aria-label="Saved sets"]')).toHaveCount(0);
    await expect(setsBtn).toBeFocused();
    // The toolbar keeps one Tab stop.
    await expect(page.locator('#toolrail-rail .toolrail-tool[tabindex="0"]')).toHaveCount(1);
  });

  test('the save item opens Toolbar settings at the set name field', async ({ page }) => {
    await openNewPost(page);
    await saveSet(page, 'basic');

    await page.locator('#toolrail-rail [data-tool="saved-sets"]').click();
    await page.locator('.toolrail-flyout[aria-label="Saved sets"] [role="menuitem"]', { hasText: 'Save the current tools' }).click();
    await expect(page.locator('#toolrail-settings-setname')).toBeFocused();
  });

  test('a checkbox hides the button, and a delete of the last set removes it', async ({ page }) => {
    await openNewPost(page);
    await saveSet(page, 'basic');
    const setsBtn = page.locator('#toolrail-rail [data-tool="saved-sets"]');
    await expect(setsBtn).toBeVisible();

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-setsbutton').uncheck();
    await expect(setsBtn).toHaveCount(0);
    expect(await getPref(page, 'toolrail-sets-button-hidden')).toBe('1');
    await page.locator('#toolrail-settings-setsbutton').check();
    await expect(setsBtn).toBeVisible();

    await page.locator('.toolrail-settings-setrow[data-config="basic"] .toolrail-settings-delset').click();
    await expect(setsBtn).toHaveCount(0);
  });

  test('a rail rebuild keeps focus on the focused button, and the id is reserved', async ({ page }) => {
    await openNewPost(page);
    await saveSet(page, 'basic');
    const setsBtn = page.locator('#toolrail-rail [data-tool="saved-sets"]');
    await setsBtn.focus();

    // A rebuild the author did not start: an extension registers a tool.
    // Focus used to jump to Select (PR #97 review).
    const registered = await page.evaluate(() =>
      window.toolrail.registerTool({ id: 'e2e-rebuild', label: 'E2E Rebuild', onActivate: () => {} })
    );
    expect(registered).toBe(true);
    await expect(page.locator('#toolrail-rail [data-tool="e2e-rebuild"]')).toHaveCount(1);
    await expect(setsBtn).toBeFocused();
    // The one Tab stop follows focus.
    await expect(page.locator('#toolrail-rail .toolrail-tool[tabindex="0"]')).toHaveCount(1);
    await expect(setsBtn).toHaveAttribute('tabindex', '0');

    // Focus on an item of an open menu: the rebuild removes the menu, and
    // focus goes to the rebuilt parent button, not the page body.
    await page.keyboard.press('ArrowRight');
    const menu = page.locator('.toolrail-flyout[aria-label="Saved sets"]');
    await expect(menu.locator('.toolrail-flyout-item').first()).toBeFocused();
    expect(await page.evaluate(() =>
      window.toolrail.registerTool({ id: 'e2e-rebuild-2', label: 'E2E Rebuild 2', onActivate: () => {} })
    )).toBe(true);
    await expect(menu).toHaveCount(0);
    await expect(setsBtn).toBeFocused();

    // The rail's ArrowRight handler opens the Saved sets menu for this
    // id, so no extension may register it.
    const refused = await page.evaluate(() =>
      window.toolrail.registerTool({ id: 'saved-sets', onActivate: () => {} })
    );
    expect(refused).toBe(false);
  });

  test('follows a sets change that comes from outside the rail', async ({ page }) => {
    await openNewPost(page);
    await saveSet(page, 'basic');
    const setsBtn = page.locator('#toolrail-rail [data-tool="saved-sets"]');
    await expect(setsBtn).toBeVisible();

    // A direct core/preferences write stands in for core's attach
    // replacing the store with both migration stamps kept: no repair
    // runs, and the button must still go (PR #97 review).
    await page.evaluate(() =>
      window.wp.data.dispatch('core/preferences').set('toolrail', 'toolrail-slot-configs', '{}')
    );
    await expect(setsBtn).toHaveCount(0);
    await page.evaluate(() =>
      window.wp.data.dispatch('core/preferences').set('toolrail', 'toolrail-slot-configs', JSON.stringify({ basic: [] }))
    );
    await expect(setsBtn).toBeVisible();
  });
});

test.describe('a saved set for each post type (#94)', () => {
  // Each test loads the editor three times (openNewPost, the account
  // write, the item under test), and a new page can wait for core's
  // pattern chooser. Firefox and WebKit on the slow harness need more
  // than the default 30 s.
  test.describe.configure({ timeout: 60000 });

  const DEFAULT_PINS = JSON.parse(BASELINE['toolrail-quick-slots']);
  const LAYOUT = ['core/quote', 'core/separator'];
  const MAP_KEY = 'toolrail-post-type-sets';

  /**
   * The account state for these tests: BASELINE pins, a set "Basic" equal
   * to them, a set "Layout", and the given extra keys. Written on the
   * server and confirmed there (setRailScope), so the next navigation
   * boots on it.
   */
  async function seedSets(page, extra) {
    await setRailScope(page, {
      ...BASELINE,
      'toolrail-slot-configs': JSON.stringify({ Basic: DEFAULT_PINS, Layout: LAYOUT }),
      ...extra,
    });
  }

  /** The main toolbar's pinned slots, as rendered. */
  function renderedPins(page) {
    return page.locator('#toolrail-rail [data-tool^="pin:"]').evaluateAll(
      (nodes) => nodes.map((n) => n.dataset.tool.slice(4))
    );
  }

  test('a page loads the set for pages when the pins match a saved set; a post does not', async ({ page }) => {
    await recordMessages(page);
    await openNewPost(page);
    await seedSets(page, { [MAP_KEY]: JSON.stringify({ page: { own: 'Layout' } }) });

    // A post has no set: nothing changes, and nothing is said.
    await openNewItem(page, 'post');
    await expect.poll(() => renderedPins(page)).toEqual(DEFAULT_PINS);
    expect((await said(page)).filter((text) => text.indexOf('the set') !== -1)).toEqual([]);

    // A page: the pins match "Basic", so "Layout" loads and is announced,
    // and shown once. Core's "Choose a pattern" dialog, when this site
    // shows one, adds one repeat after it closes (tests below).
    const { chooser } = await openNewItem(page, 'page');
    await expect.poll(() => renderedPins(page)).toEqual(LAYOUT);
    const message = 'Loaded the set "Layout" for Pages.';
    await expect.poll(() => said(page)).toContain('snackbar: ' + message);
    await expect.poll(async () => (await said(page)).filter((text) => text === message).length).toBe(chooser ? 2 : 1);
    expect((await said(page)).filter((text) => text === 'snackbar: ' + message)).toHaveLength(1);
    await waitForSavedPref(page, 'toolrail-quick-slots', (v) => v === JSON.stringify(LAYOUT));
  });

  test('the message is spoken again once core\'s "Choose a pattern" dialog closes', async ({ page }) => {
    await recordMessages(page);
    await openNewPost(page);
    await seedSets(page, { [MAP_KEY]: JSON.stringify({ page: { own: 'Layout' } }) });

    const { chooser } = await openNewItem(page, 'page', { keepChooser: true });
    test.skip(!chooser, 'The theme of this site has no starter patterns for pages, so core shows no dialog.');
    const message = 'Loaded the set "Layout" for Pages.';
    await expect.poll(() => renderedPins(page)).toEqual(LAYOUT);
    const count = async () => (await said(page)).filter((text) => text === message).length;
    // Once while the dialog is open (where a screen reader can miss it) …
    await expect.poll(count).toBe(1);
    const dialog = page.getByRole('dialog', { name: 'Choose a pattern' });
    await expect(dialog).toBeVisible();
    // … and once more when it closes, by Escape here.
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect.poll(count).toBe(2);
  });

  test('with no "Choose a pattern" dialog the message is spoken once', async ({ page }) => {
    await recordMessages(page);
    await openNewPost(page);
    await seedSets(page, { [MAP_KEY]: JSON.stringify({ post: { own: 'Layout' } }) });

    await openNewItem(page, 'post');
    await expect.poll(() => renderedPins(page)).toEqual(LAYOUT);
    const message = 'Loaded the set "Layout" for Posts.';
    await expect.poll(() => said(page)).toContain(message);
    // The rail stops watching for the dialog 1 s after the block patterns
    // have loaded (START_DIALOG_GRACE_MS). Wait past that, then count.
    await page.waitForFunction(() => window.wp.data.select('core').hasFinishedResolution('getBlockPatterns', []), null, { timeout: 15000 });
    await page.waitForTimeout(1500);
    expect(await page.locator('.editor-start-page-options__modal').count()).toBe(0);
    expect((await said(page)).filter((text) => text === message)).toEqual([message]);
  });

  test('unsaved pins on a page are kept, and the author is told about the set', async ({ page }) => {
    await recordMessages(page);
    await openNewPost(page);
    await seedSets(page, {
      'toolrail-quick-slots': JSON.stringify(['core/quote']),
      [MAP_KEY]: JSON.stringify({ page: { own: 'Layout' } }),
    });

    await openNewItem(page, 'page');
    const message = 'Pages use the set "Layout". Load it from Saved sets.';
    await expect.poll(() => said(page)).toContain('snackbar: ' + message);
    expect(await said(page)).toContain(message);
    expect(await renderedPins(page)).toEqual(['core/quote']);
    expect(await getPref(page, 'toolrail-quick-slots')).toBe(JSON.stringify(['core/quote']));
  });

  test('loads after a late preferences attach on a fresh browser', async ({ page }) => {
    await recordMessages(page);
    await openNewPost(page);
    // Core makes the late read only up to WordPress 7.1. From 7.2, core's
    // persistence layer starts from an empty object when no data is
    // preloaded and never reads the account over REST, so the late attach
    // this test pins cannot happen there (#162). The skip comes before the
    // page below opens, because on 7.2 that page does harm: its first save
    // writes its almost empty store over the whole account. The welcome
    // guide was then on again, and its overlay took the clicks of the tests
    // after this one (#183). The version is in the admin body class
    // branch-X-Y. On an older WordPress, a missing read is a fault, and the
    // test fails.
    const branch = await page.evaluate(() => (document.body.className.match(/\bbranch-(\d+)-(\d+)\b/) || []).slice(1).map(Number));
    const noLateRead = branch.length === 2 && (branch[0] > 7 || (branch[0] === 7 && branch[1] >= 2));
    test.skip(noLateRead, 'This WordPress makes no late preferences read (WordPress 7.2 and later), so there is no late attach to test.');
    await seedSets(page, { [MAP_KEY]: JSON.stringify({ page: { own: 'Layout' } }) });

    // A fresh account's path through core: no preloaded preferences and
    // no local copy, so core's persistence layer reads the account over
    // REST and then replaces the whole store, after the rail has booted.
    // The page HTML is changed to preload nothing, the local copy is
    // removed before core's scripts run, and the REST read is held back.
    await page.addInitScript(() => {
      Object.keys(window.localStorage).forEach((key) => {
        if (key.indexOf('WP_PREFERENCES_USER_') === 0) {
          window.localStorage.removeItem(key);
        }
      });
    });
    await page.route((url) => url.pathname.endsWith('/post-new.php') && url.searchParams.get('post_type') === 'page', async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const changed = html.replace(/var serverData = [^\n]*;/, 'var serverData = null;');
      expect(changed).not.toBe(html);
      await route.fulfill({ response, body: changed });
    });
    let attachRead = false;
    await page.route((url) => {
      const route = url.searchParams.get('rest_route') || url.pathname;
      return /\/wp\/v2\/users\/me$/.test(route) && url.searchParams.get('context') === 'edit';
    }, async (route) => {
      if (route.request().method() !== 'GET') {
        return route.fallback();
      }
      attachRead = true;
      await new Promise((r) => setTimeout(r, 2000));
      return route.fallback();
    });

    await openNewItem(page, 'page');
    await expect.poll(() => renderedPins(page)).toEqual(LAYOUT);
    expect(attachRead).toBe(true);
    await expect.poll(() => said(page)).toContain('snackbar: Loaded the set "Layout" for Pages.');
    await page.unrouteAll({ behavior: 'wait' });
  });

  test('the Saved sets menu maps the post type, moves it, and removes it', async ({ page }) => {
    await openNewPost(page);
    await seedSets(page, {});
    await openNewItem(page, 'page');

    const setsBtn = page.locator('#toolrail-rail [data-tool="saved-sets"]');
    const menu = page.locator('.toolrail-flyout[aria-label="Saved sets"]');
    await setsBtn.click();
    const checks = menu.locator('[role="menuitemcheckbox"]');
    await expect(checks).toHaveCount(2);
    await expect(checks.first()).toHaveText('Use for Pages');
    await expect(checks.first()).toHaveAccessibleName('Use for Pages: Basic');
    await expect(checks.nth(1)).toHaveAccessibleName('Use for Pages: Layout');
    await expect(menu.locator('[aria-checked="true"][role="menuitemcheckbox"]')).toHaveCount(0);
    // Each set's check item comes right after the set.
    expect(await menu.locator('.toolrail-flyout-item').evaluateAll(
      (nodes) => nodes.map((n) => n.getAttribute('role') + ':' + (n.getAttribute('aria-label') || n.textContent))
    )).toEqual([
      'menuitemradio:Basic',
      'menuitemcheckbox:Use for Pages: Basic',
      'menuitemradio:Layout',
      'menuitemcheckbox:Use for Pages: Layout',
      'menuitem:Save the current tools as a set…',
    ]);

    await checks.nth(1).click();
    await expect(menu).toHaveCount(0);
    await expect(setsBtn).toBeFocused();
    expect(JSON.parse(await getPref(page, MAP_KEY))).toEqual({ page: { own: 'Layout' } });
    // The author's own choice never loads anything.
    expect(await renderedPins(page)).toEqual(DEFAULT_PINS);
    await expect.poll(() => liveText(page)).toContain('Pages now use the set "Layout".');

    // By keyboard: open, go to "Basic"'s check item, press Space. One set
    // per post type, so the mapping moves.
    await page.keyboard.press('ArrowRight');
    await expect(menu.locator('[role="menuitemcheckbox"][aria-checked="true"]')).toHaveAccessibleName('Use for Pages: Layout');
    await expect(menu.locator('.toolrail-flyout-item').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.locator('[role="menuitemcheckbox"]').first()).toBeFocused();
    await page.keyboard.press('Space');
    await expect(menu).toHaveCount(0);
    await expect(setsBtn).toBeFocused();
    expect(JSON.parse(await getPref(page, MAP_KEY))).toEqual({ page: { own: 'Basic' } });

    // Escape still closes the menu and returns focus.
    await page.keyboard.press('ArrowRight');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(setsBtn).toBeFocused();

    // Unchecking removes the entry.
    await setsBtn.click();
    await menu.locator('[role="menuitemcheckbox"][aria-checked="true"]').click();
    expect(JSON.parse(await getPref(page, MAP_KEY))).toEqual({});
    await expect.poll(() => liveText(page)).toContain('Pages no longer use the set "Basic".');
    await waitForSavedPref(page, MAP_KEY, (v) => v === '{}');
  });

  test('Toolbar settings lists the post types of a set; Remove and a delete clear them', async ({ page }) => {
    await openNewPost(page);
    await seedSets(page, { [MAP_KEY]: JSON.stringify({ page: { own: 'Layout' }, post: { own: 'Layout' }, product: { own: 'Basic' } }) });
    await openNewItem(page, 'post');

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    const layoutRow = page.locator('.toolrail-settings-setrow[data-config="Layout"]');
    const types = layoutRow.locator('.toolrail-settings-posttyperow');
    await expect(types).toHaveCount(2);
    await expect(types.nth(0)).toContainText('Used for Pages');
    await expect(types.nth(1)).toContainText('Used for Posts');
    // A post type the site does not register shows its slug.
    await expect(page.locator('.toolrail-settings-setrow[data-config="Basic"] .toolrail-settings-posttyperow')).toContainText('Used for product');
    await expect(types.nth(0).locator('button')).toHaveAccessibleName('Remove the set Layout from Pages');

    await types.nth(0).locator('button').click();
    await expect(types).toHaveCount(1);
    await expect(page.locator('#toolrail-settings-status')).toHaveText('Pages no longer use the set "Layout".');
    // Focus stays in the set's row.
    await expect(types.nth(0).locator('button')).toBeFocused();
    expect(JSON.parse(await getPref(page, MAP_KEY))).toEqual({ post: { own: 'Layout' }, product: { own: 'Basic' } });

    // Deleting the set returns its post types to "no set", in the
    // account too. The other set's entry stays.
    await layoutRow.locator('.toolrail-settings-delset').click();
    await expect(layoutRow).toHaveCount(0);
    await waitForSavedPref(page, MAP_KEY, (v) => v === JSON.stringify({ product: { own: 'Basic' } }));
  });

  for (const [label, value] of [
    ['an unknown set name', JSON.stringify({ page: { own: 'No such set' } })],
    ['a plain string', JSON.stringify({ page: 'Layout' })],
    ['an empty name', JSON.stringify({ page: { own: '' } })],
    ['a shared ID that is not a string', JSON.stringify({ page: { shared: 5 } })],
    ['a shared ID that is not digits', JSON.stringify({ page: { shared: 'abc' } })],
    ['an unknown shape', JSON.stringify({ page: { own: 'Layout', shared: '5' } })],
    ['a number', JSON.stringify({ page: 5 })],
    ['JSON that is not an object', JSON.stringify(['page', 'Layout'])],
    ['text that is not JSON', 'not json {{{'],
  ]) {
    test(`a bad entry (${label}) does not stop the editor or change the pins`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => {
        // Not an exception: WebKit reports each request that is canceled
        // when the test leaves the first page this way. They are core's
        // (authors, templates, notes), a different one each time.
        if (!/due to access control checks\.$/.test(e.message)) {
          errors.push(e.message);
        }
      });
      await recordMessages(page);
      await openNewPost(page);
      await seedSets(page, { [MAP_KEY]: value });

      await openNewItem(page, 'page');
      await expect(page.locator('#toolrail-rail [data-tool="saved-sets"]')).toBeVisible();
      expect(await renderedPins(page)).toEqual(DEFAULT_PINS);
      expect((await said(page)).filter((text) => text.indexOf('the set') !== -1)).toEqual([]);
      // The menu still opens, with nothing checked for Pages.
      await page.locator('#toolrail-rail [data-tool="saved-sets"]').click();
      await expect(page.locator('.toolrail-flyout [role="menuitemcheckbox"]')).toHaveCount(2);
      await expect(page.locator('.toolrail-flyout [role="menuitemcheckbox"][aria-checked="true"]')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
});

/**
 * Regressions found by driving the editor by hand (2026-08-26). Each test
 * here failed before its fix; the block-count assertions in
 * 'armed-tool insertion' were tightened in the same pass, because the
 * originals could not see the stray-block bug at all.
 */
test.describe('regressions', () => {
  test('a set file listing the same block twice yields one button', async ({ page }) => {
    await openNewPost(page);

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-import').setInputFiles({
      name: 'dupes.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          format: 'toolrail-set',
          version: 1,
          name: 'dupes',
          blocks: ['core/quote', 'core/quote', 'core/separator'],
        })
      ),
    });

    const status = page.locator('#toolrail-settings-status');
    await expect(status).toContainText('Imported "dupes" (2 blocks).');
    await expect(status).toContainText('1 repeated block was listed once.');

    // Load it: the rail must render one button per block, not two sharing a
    // data-tool id.
    await page.locator('.toolrail-settings-load').first().click();
    await expect(page.locator('#toolrail-rail [data-tool="pin:core/quote"]')).toHaveCount(1);
  });

  test('saved sets survive storage failing part-way through a session', async ({ page }) => {
    await openNewPost(page);

    // Save a set the normal way, so it is genuinely in localStorage.
    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await page.locator('#toolrail-settings-setname').fill('kit');
    await page.locator('.toolrail-settings-saveset').click();
    await expect(page.locator('.toolrail-settings-setrow')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Now make storage start throwing mid-session, the way a quota hit
    // would. readKey must already have mirrored what it read, or the rail
    // and the saved sets vanish until reload.
    await page.evaluate(() => {
      const proto = window.Storage.prototype;
      proto.setItem = function () {
        throw new Error('QuotaExceededError');
      };
      proto.getItem = function () {
        throw new Error('SecurityError');
      };
    });

    // Force a re-read through the plugin's own paths.
    await page.evaluate(() => window.toolrail.moveSlot('core/heading', -1));

    const state = await page.evaluate(() => ({
      slots: Array.from(document.querySelectorAll('#toolrail-rail [data-tool^="pin:"]')).map(
        (b) => b.dataset.tool
      ),
    }));
    expect(state.slots.length).toBe(4);

    await page.locator('#toolrail-rail [data-tool="settings"]').click();
    await expect(page.locator('.toolrail-settings-setrow')).toHaveCount(1);
  });
});
