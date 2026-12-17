/**
 * Preload for `node --require`: a server that names no host listens on
 * 127.0.0.1, not on every network interface.
 *
 * scripts/playground.js loads this into the Playground CLI. The CLI's
 * `server` command calls `express().listen(port)` with no host (seen in
 * @wp-playground/cli 3.1.68 and 3.1.71, packages/playground/cli/src/
 * start-server.ts), so Node binds 0.0.0.0. The CLI has no option for the
 * host. The demo logs every visitor in as the administrator and mounts
 * this checkout read-write, so a listener on the local network lets any
 * device there read and change the checkout.
 *
 * A listen() call that names a host, a Unix socket path or a handle is not
 * changed. Remove this file when the CLI binds to a loopback address by
 * default or gets an option for the host. Upstream issue:
 * https://github.com/WordPress/wordpress-playground/issues/4224, fix in
 * https://github.com/WordPress/wordpress-playground/pull/4463 (open on
 * 2026-12-17). The Host header check from #4733 does not cover this: it
 * accepts any IP address.
 */
const net = require('net');

const HOST = '127.0.0.1';
const originalListen = net.Server.prototype.listen;

net.Server.prototype.listen = function listenOnLoopback(...args) {
  const first = args[0];
  if (typeof first === 'number' && typeof args[1] !== 'string') {
    // listen(port[, backlog][, callback]) -> listen(port, host, ...)
    args.splice(1, 0, HOST);
  } else if (first !== null && typeof first === 'object' && 'port' in first && !first.host && !first.path && !first.fd && !first.handle) {
    // listen({ port, ... }) -> listen({ port, host, ... })
    args[0] = { ...first, host: HOST };
  }
  return originalListen.apply(this, args);
};
