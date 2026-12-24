# Releasing EditRail

How the plugin gets from a git commit to WordPress.org. GitHub is the source of truth. WordPress.org SVN (`https://plugins.svn.wordpress.org/editrail`) is a deploy target that only GitHub Actions writes to. Nobody commits to SVN by hand.

## What runs where

| Trigger | Workflow | What happens |
|---|---|---|
| Any pull request (each push to it) | `.github/workflows/ci.yml` | Lint (ESLint, stylelint and PHPCS, with no wp-env), version check, PHPUnit, Playwright e2e on a wp-env WordPress, the blueprint check, and a packaging proof (`npm run package` must succeed). The e2e suite runs in Chromium, Firefox and WebKit. Each browser runs in 3 shards, so there are 9 e2e jobs in parallel, and each job name shows its browser and shard. A new push to the PR cancels the run before it. If the PR changes only Markdown files, the issue templates or `.wordpress-org/`, the e2e jobs are skipped. If the lint job fails, the e2e jobs do not start. Approve a PR only when this is green. |
| Push to `main` (the merge) | `.github/workflows/ci.yml` | Lint, version check, PHPUnit, blueprint check and the packaging proof only. The e2e suite is skipped: the merged code passed it on the PR. |
| Actions → CI → Run workflow | `.github/workflows/ci.yml` | The full set, plus `editrail.zip` is kept as a build artifact for 7 days. Use this to get a test build of any branch. |
| Each Monday, Actions → Compatibility → Run workflow, or a PR that changes `compat.yml` | `.github/workflows/compat.yml` | The e2e suite on WordPress nightly with the latest Gutenberg plugin, in the same 3 browsers and 3 shards as `ci.yml` (#160). It never runs on other PRs, so it cannot block a merge. Each job log names the WordPress and plugin versions it tested. A failed shard keeps its Playwright output for 14 days and prints the wp-env logs. GitHub notifies one person of a failed scheduled run: the person who last changed the schedule or, after the workflow was turned off and on again, the person who turned it on. The email comes only when that person's Actions notifications are on. GitHub turns off a scheduled workflow after 60 days with no activity in the repository: turn it on again in the Actions tab. |
| Push to `main`, each Monday, Actions → System package cache → Run workflow, or a PR that changes the cache files | `.github/workflows/apt-cache.yml` | For each browser, installs the Ubuntu packages that Playwright needs and keeps the `.deb` files in an Actions cache. The e2e jobs in `ci.yml` restore this cache, so a slow Ubuntu mirror does not stop them (#81). A new cache is saved only when the packages change. An install that stops at its time limit still saves the packages it finished, and the next run downloads the rest. |
| A GitHub Release is **published**, pre-release unchecked | `.github/workflows/release.yml` | Version guard against the tag, then deploy to WordPress.org: SVN `trunk`, `tags/X.Y.Z`, and `assets/` from `.wordpress-org/`. The zip the action built is attached to the Release. |
| A GitHub Release is **published**, pre-release checked | `.github/workflows/release.yml` | Version guard, then `editrail.zip` is attached to the Release. WordPress.org is not touched. |
| Actions → WP.org Readme/Assets Sync → Run workflow | `.github/workflows/wporg-assets.yml` | Pushes `readme.txt` and `.wordpress-org/` to WordPress.org without a release. Use it for a "Tested up to" bump, a readme fix, or new screenshots. |
| The repository owner mentions `@claude` in a PR comment or a review body | `.github/workflows/claude-review.yml` | Claude reviews the PR and comments on it. Every run is a review: Claude cannot commit or push, and a request for a fix gets a suggested change. Use it when the CodeRabbit review is rate limited. A mention from anyone else, or in a comment on a code line, does nothing. To ask about a line, name the file and line in the PR comment. It works only after the workflow is on `main`. |

## One-time setup

The two workflows that write to SVN need two repository secrets (GitHub → Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `SVN_USERNAME` | The WordPress.org username that owns the plugin. |
| `SVN_PASSWORD` | The SVN password from the WordPress.org profile (Account → Edit → SVN password). This is not the login password. |

The Claude review workflow needs the Claude GitHub app installed on this repository and one more secret:

| Secret | Value |
|---|---|
| `CLAUDE_CODE_OAUTH_TOKEN` | The token that `claude setup-token` prints. It uses the maintainer's Claude plan (Pro or Max). |

Before the first stable release, publish a pre-release once (`v1.0.1-beta.1` with "Set as a pre-release" checked) to prove the workflow runs. A pre-release never touches SVN.

## Cut a release

1. Set the version in all six places: `editrail.php` header `Version:`, `TOOLRAIL_VERSION`, `readme.txt` `Stable tag:`, `package.json` `version`, and the two `version` entries at the top of `package-lock.json` (or run `npm install --package-lock-only` after `package.json`). All but `Stable tag` must agree, or CI fails. `Stable tag` must equal them for a stable release. For a beta, leave `Stable tag` at the last stable version (lower than the code version); CI accepts that state. Add a changelog entry to `readme.txt` and, if the release needs one, an upgrade notice of 300 characters or fewer.
2. Check locally: `node scripts/check-versions.js` and `npm run package`. Open the zip. Make sure that nothing from `private/`, `tests/` or `node_modules/` is in it.
3. Commit and push to `main`. Wait for CI to pass.
4. GitHub → Releases → Draft a new release. Create tag `vX.Y.Z` on `main`. Write the release notes. For a beta, tag `vX.Y.Z-beta.N` and select "Set as a pre-release". A beta keeps `Stable tag` at the last stable version, which is lower than the beta's base version, and the guard checks that.
5. Publish. The Release workflow deploys in a few minutes. Check the plugin page on WordPress.org: the version, the changelog, and the assets. Install the release from WordPress.org on a clean site once.

## What ships

`.distignore` decides. Everything not listed there goes into the zip and into SVN `trunk`. A new production file ships automatically. A new dev-only file must be added to `.distignore`. `scripts/package.js` refuses to build if a file the plugin needs to run is excluded. The deploy action reads the same file, so the zip and trunk always agree.

There is no build step. The plugin ships its source JS and CSS unchanged.

## Listing assets

`.wordpress-org/` holds everything that goes to SVN `assets/`, which is the listing, not the plugin:

| File | What it is |
|---|---|
| `icon-128x128.png`, `icon-256x256.png`, `icon.svg` | The plugin icon. |
| `banner-772x250.png`, `banner-1544x500.png` | The header image on the plugin page. |
| `screenshot-1.png` … | The screenshots. Their captions are the numbered list under `== Screenshots ==` in `readme.txt`; the numbers must match. |
| `blueprints/blueprint.json` | The Live Preview blueprint. Generated; see below. |

`node scripts/screenshots.js` regenerates the screenshots. It uses the same site variables and defaults as the e2e suite (see "Run the e2e tests against wp-env locally"). See the script header for the other variables. `node scripts/wordmark.js` regenerates the icon and banner from `scripts/wordmark/wordmark.html`. `scripts/wordmark/banner.svg` is the same banner as an editable vector with live text in Inter, for a vector editor; it is a source, not a listing asset. Removing a file from `.wordpress-org/` removes it from WordPress.org on the next sync.

## Run the e2e tests against wp-env locally

`.wp-env.json` maps this checkout in as the plugin. With Docker running:

```
npx wp-env start
npm run test:e2e
npx wp-env stop
```

The suite and `scripts/screenshots.js` read these variables from the environment, or from a `.env` file at the repository root. A variable set on the command line wins over `.env`.

| Variable | What it sets |
|---|---|
| `TOOLRAIL_URL` | The site root. It defaults to `http://localhost:8888`, the wp-env site. |
| `TOOLRAIL_ADMIN_USER` | The admin login. It defaults to `admin`. |
| `TOOLRAIL_ADMIN_PASS` | The admin password. It defaults to `password`, the wp-env default. |
| `TOOLRAIL_BROWSERS` | The browsers for the e2e suite: `chromium`, `firefox` or `webkit`, or a list with commas, for example `chromium,webkit`. It defaults to `chromium`. Install each browser once with `npx playwright install <browser>`. |

To run one browser, set `TOOLRAIL_BROWSERS` to that browser. CI does this in each e2e job.

The suite changes the rail settings of the account it logs in with. It saves your own settings when it logs in, runs every test from the defaults, and restores your settings when the run ends. It also turns off the editor's welcome guide for that account, and it does not turn the guide on again. It prints what it saved and what it restored. If a run stops before the restore, the next run keeps the saved copy and restores it at its end. The saved copy is one file per account in `tests/e2e/.auth/`, and the restore writes only to the account that the file names. Run one suite at a time on one account: a run stops at login while another run (e2e or NVDA) is using the same account, because two runs at once overwrite each other's saved copy.

The default site is a loopback address, so the login cannot send a password to another machine when no variable is set. To use your own WordPress site, copy `.env.example` to `.env` and set the three values. The site you set receives the admin password. A plain `http://` URL for a host that is not local stops the login before the password is typed; use `https://`, or set `WP_ALLOW_HTTP=1` for a trusted intranet host. The NVDA journeys below apply the same rule.

## Run the screen-reader journeys locally

`npm run test:sr` runs the NVDA journeys in `tests/e2e-sr/`. They are not part of CI. They run on Windows only, in a headed Firefox with a portable NVDA attached, and they take the keyboard while they run. Keep the screen unlocked, and turn on Do not disturb first: Windows does not let the browser pass a notification that has the focus, and the journey then stops.

Install the screen-reader tooling once on the machine:

```
npx @guidepup/setup setup
npx @guidepup/setup install nvda
npx playwright install firefox
```

This suite reads its variables from a `.env` file at the repository root. `playwright.nvda.config.js` and `tests/e2e-sr/global-setup.js` load it with `dotenv`. A variable set on the command line wins over `.env`.

| Variable | What it sets |
|---|---|
| `WP_BASE_URL` | The site the journeys run against. It defaults to `http://localhost:8888`, the wp-env site. |
| `WP_USERNAME` | The account `global-setup.js` logs in with. It has no default: the run stops without it. |
| `WP_PASSWORD` | The password for that account. It has no default: the run stops without it. |

Copy `.env.example` to `.env` and fill it in. `.env` holds a password: it is in `.gitignore` and in `.distignore`, so it stays out of git and out of the zip. A `WP_BASE_URL` that is not a local host must use HTTPS, because the login posts the password; `WP_ALLOW_HTTP=1` allows a trusted intranet host. The e2e suite and `scripts/screenshots.js` apply the same rule (`scripts/lib/safe-base-url.js`).

The journeys write to the account they log in with, the same as the e2e suite. Each one starts from the four default pins and creates a post, then deletes the post again. Your own rail settings are saved when the run logs in and restored when it ends. The run also turns off the editor's welcome guide for that account, and it does not turn the guide on again. If the cleanup fails, the run prints a warning and adds a `cleanup` annotation to that test.

## The Playground blueprint

`.wordpress-org/blueprints/blueprint.json` is the WordPress.org Live Preview: it installs Twenty Twenty-Five, Typography Stylist and this plugin by slug, seeds the admin's editor preferences (no welcome guide; the default tools plus the Typography Stylist block pinned, with a custom name), publishes a demo post, logs in, and opens that post in the editor. It is generated. Do not edit it by hand.

1. Edit `scripts/playground/demo-content.php` (the `runPHP` step) or `scripts/playground/demo-fonts.php` (the fonts must-use plugin).
2. Run `npm run playground:build`. Commit the PHP and the blueprint together. CI runs `npm run playground:check` and fails when they disagree.
3. Test it: `npm run playground` runs the demo against this checkout in the Playground CLI and prints a local URL. Open the demo post and check that no block shows an "invalid content" notice.

`npm run playground:url` prints a playground.wordpress.net link that installs the plugin from the latest GitHub Release zip. It works only while the repository is public, because the zip must be reachable without authentication. Pass `--zip=<url>` to use another public zip.

The blueprint reaches WordPress.org with every stable release. A committer turns the Live Preview on from the plugin's Advanced view on WordPress.org.
