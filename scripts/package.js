/**
 * Build the distributable plugin zip: editrail.zip
 *
 * The file set is driven ENTIRELY by .distignore (gitignore syntax): every
 * file not excluded there is shipped. A WordPress.org deploy action reads
 * the same file, so the zip built here matches what a deploy would push to
 * SVN trunk. To change what ships, edit .distignore — never this script.
 *
 * Usage:
 *   node scripts/package.js          # build zip, remove the staging dir
 *   node scripts/package.js --keep   # keep build/editrail/ for inspection
 *   node scripts/package.js --allow-untracked
 *                                    # also ship files that git does not track
 *
 * There is no build step: the plugin ships its source JS/CSS as-is (no
 * minification, no bundling), so a clean checkout is already packageable.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
// archiver 8 is an ES module with named exports (ZipArchive, TarArchive,
// ...); the archiver('zip', ...) factory is gone. require() of an ES
// module needs Node 20.19+ or 22.12+.
const { ZipArchive } = require('archiver');
const ignore = require('ignore');

const pluginSlug = 'editrail';
const rootDir = path.join(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const distDir = path.join(buildDir, pluginSlug);
const zipFile = path.join(rootDir, `${pluginSlug}.zip`);
const keepStaging = process.argv.includes('--keep');
const allowUntracked = process.argv.includes('--allow-untracked');

const distignorePath = path.join(rootDir, '.distignore');
if (!fs.existsSync(distignorePath)) {
  console.error('Cannot package: .distignore not found at repo root.');
  process.exit(1);
}
const ig = ignore().add(fs.readFileSync(distignorePath, 'utf8'));

// Preflight: the main file does an unconditional require_once on the
// includes, and enqueues the assets — a zip without any of these fatals
// on activation or mounts nothing. The rail's scripts are the files that
// toolrail_rail_scripts() in includes/rail.php registers (#102). Two
// failures look alike in the editor, and are found in different places:
//  - A file missing from the zip: rail.php still registers its handle, so
//    WordPress prints every rail script. The browser's request for the
//    missing file fails, and the guard at the top of each later rail file
//    stops it: no rail. Check the package (this list).
//  - A handle that is not registered: WordPress itself does not print
//    `toolrail-editor-rail` or any provider script that depends on it.
//    Check toolrail_rail_scripts().
const requiredFiles = [
  'editrail.php',
  'readme.txt',
  'includes/providers.php',
  'includes/rail.php',
  'uninstall.php',
  'includes/uninstall.php',
  'assets/editor-rail-core.js',
  'assets/editor-rail-registry.js',
  'assets/editor-rail-tools.js',
  'assets/editor-rail-settings.js',
  'assets/editor-rail-overview.js',
  'assets/editor-rail-dom.js',
  'assets/editor-rail.js',
  'assets/editor-rail.css',
];
const missing = requiredFiles.filter((rel) => !fs.existsSync(path.join(rootDir, rel)));
if (missing.length > 0) {
  console.error('Cannot package: required files are missing:');
  missing.forEach((rel) => console.error(`  - ${rel}`));
  process.exit(1);
}
const excluded = requiredFiles.filter((rel) => ig.ignores(rel));
if (excluded.length > 0) {
  console.error('Cannot package: .distignore excludes files the plugin cannot run without:');
  excluded.forEach((rel) => console.error(`  - ${rel}`));
  process.exit(1);
}

console.log('Cleaning previous build...');
if (fs.existsSync(buildDir)) {
  fs.rmSync(buildDir, { recursive: true, force: true });
}
if (fs.existsSync(zipFile)) {
  fs.unlinkSync(zipFile);
}

console.log('Staging production files (.distignore-driven)...');
let fileCount = 0;
const stagedFiles = [];
copyTree(rootDir, '');
console.log(`Staged ${fileCount} files`);

// .distignore is a list of what NOT to ship, and the walk above reads the
// working tree, not git. A file that is in neither list (a local .npmrc
// or auth.json with a token, an editor folder, a debug.log) would go into
// the zip. A clean CI checkout has no such file; a developer's checkout
// can. So every staged file must be one that git tracks.
const untracked = untrackedFiles(stagedFiles);
if (untracked.length > 0 && !allowUntracked) {
  console.error('Cannot package: these files would ship, but git does not track them:');
  untracked.forEach((rel) => console.error(`  - ${rel}`));
  console.error('Add each one to git or to .distignore, or delete it. To ship them as they are, pass --allow-untracked.');
  fs.rmSync(buildDir, { recursive: true, force: true });
  process.exit(1);
}

console.log('Creating zip...');
const output = fs.createWriteStream(zipFile);
const archive = new ZipArchive({ zlib: { level: 9 } });

output.on('close', function () {
  console.log(`Package created: ${pluginSlug}.zip (${archive.pointer()} bytes)`);
  if (keepStaging) {
    console.log(`Staging dir kept: ${distDir}`);
  } else {
    fs.rmSync(buildDir, { recursive: true, force: true });
  }
  console.log('Packaging complete.');
});

archive.on('error', function (err) {
  console.error('Error creating zip:', err.message);
  process.exit(1);
});

archive.pipe(output);
// Top-level folder inside the zip = the plugin slug, like wp.org zips.
// Modes are set per entry: an options-object `mode` applies 0755 to every
// FILE too, and an admin unzipping by hand on Linux would get a
// world-executable editrail.php. Explicit rather than inherited from the
// host, so a zip built on Windows (which reports 0666/0777) matches CI's.
archive.directory(distDir, pluginSlug, (entry) => {
  entry.mode = entry.stats && entry.stats.isDirectory() ? 0o755 : 0o644;
  return entry;
});
archive.finalize();

/**
 * Recursively copy everything under rootDir/relBase not excluded by
 * .distignore into the staging dir.
 */
function copyTree(absDir, relBase) {
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (ig.ignores(rel) || ig.ignores(`${rel}/`)) {
        continue;
      }
      copyTree(path.join(absDir, entry.name), rel);
    } else {
      if (ig.ignores(rel)) {
        continue;
      }
      const destPath = path.join(distDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(path.join(absDir, entry.name), destPath);
      fileCount++;
      stagedFiles.push(rel);
    }
  }
}

/**
 * The staged files that git does not track. In a source download (no .git
 * in this folder) there is no list to compare with: the build goes on with
 * a warning, and git is not asked. Git would find a repository in a parent
 * folder, such as a site repository around wp-content, and list none of
 * these files. In a git checkout (.git is a folder, or a file in a
 * worktree) a failed git call stops the build, because the check would
 * otherwise pass without running; --allow-untracked builds anyway.
 *
 * @param {string[]} relFiles Paths relative to the repo root, with "/".
 * @return {string[]} The untracked ones.
 */
function untrackedFiles(relFiles) {
  if (!fs.existsSync(path.join(rootDir, '.git'))) {
    console.warn('! No .git in this folder; the check for untracked files did not run.');
    return [];
  }
  const result = spawnSync('git', ['ls-files', '-z'], { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const reason = result.error ? result.error.message : String(result.stderr || '').trim();
    if (!allowUntracked) {
      console.error(`Cannot package: this is a git checkout, but git could not list its files (${reason}).`);
      console.error('Fix git (for example safe.directory), or pass --allow-untracked to build without the check.');
      fs.rmSync(buildDir, { recursive: true, force: true });
      process.exit(1);
    }
    console.warn('! Could not list the files git tracks; the check for untracked files did not run.');
    return [];
  }
  const tracked = new Set(result.stdout.split('\0').filter(Boolean));
  return relFiles.filter((rel) => !tracked.has(rel));
}
