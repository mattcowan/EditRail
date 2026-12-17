/**
 * EditRail — loopback preload spec.
 *
 * scripts/lib/loopback-only.js, which `npm run playground` loads into the
 * Playground CLI so its server listens on 127.0.0.1. It needs no browser,
 * opens no page and starts no WordPress: each case runs a child Node
 * process with the preload, starts a server on port 0, prints the bound
 * address and closes it.
 *
 * Like every spec in this folder, it NEVER saves a post (helpers.js).
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { test, expect, AUTH } = require('./helpers');

test.use({ storageState: AUTH });

const PRELOAD = path.join(__dirname, '..', '..', 'scripts', 'lib', 'loopback-only.js');

/**
 * The address a server binds when `listenCall` runs with the preload.
 *
 * @param {string} listenCall JavaScript that calls listen() on `s` and then
 *                            runs `done`.
 * @return {string} The bound address, for example "127.0.0.1".
 */
function boundAddress(listenCall) {
  const code = `const s = require('http').createServer(); const done = () => { process.stdout.write(s.address().address); s.close(); }; ${listenCall}`;
  const result = spawnSync(process.execPath, ['--require', PRELOAD, '-e', code], { encoding: 'utf8', timeout: 15000 });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim();
}

test.describe('loopback preload (scripts/lib/loopback-only.js)', () => {
  test('a listen() call with no host binds 127.0.0.1', () => {
    // The shape the Playground CLI uses: express().listen(port, callback).
    expect(boundAddress('s.listen(0, done);')).toBe('127.0.0.1');
    expect(boundAddress('s.listen(0, 511, done);')).toBe('127.0.0.1');
    expect(boundAddress('s.listen({ port: 0 }, done);')).toBe('127.0.0.1');
  });

  test('a listen() call that names a host is not changed', () => {
    // 0.0.0.0 on purpose: the preload would have changed it to 127.0.0.1.
    // Port 0 and an immediate close, so nothing stays open.
    expect(boundAddress("s.listen(0, '0.0.0.0', done);")).toBe('0.0.0.0');
    expect(boundAddress("s.listen({ port: 0, host: '0.0.0.0' }, done);")).toBe('0.0.0.0');
  });
});
