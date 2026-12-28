/**
 * The box a bot runs in, as the short list of actions the rest of this Worker may ask of it. Today every box is a
 * Cloudflare Container beside its Durable Object. A computer of our own can stand in later by answering the same list
 * (SUPA-316), so nothing outside this file names `ctx.container`, and a route is handed over as the plan's own data
 * rather than as a Cloudflare handler (`test/box.test.mjs` holds both).
 *
 * - `running`, `images`: whether it is up, and the images it can start from (null under the default policy).
 * - `start(options)`, `exec(command, options)`, `destroy()`, `monitor()`, `setInactivityTimeout(ms)`.
 * - `snapshotContainer(options)`: keeps its files, as `workspace.js` stores them.
 * - `getTcpPort(port)`: the Codex transport's own small server.
 * - `route(intercept)`: sends one host's requests through a handler outside the box. `intercept` is one of
 *   `egressPlan`'s: `{kind: "inject" | "allow", protocol, host, props}`. A secret's props go to that handler and never
 *   into the box. Routing a host again replaces its handler, on a running box too.
 */
export function boxOf(ctx) {
  // `ctx.container` is read at each use: its methods need it as `this`, and `running` changes while a run waits.
  return {
    get running() {
      return ctx.container?.running === true;
    },
    get images() {
      return ctx.container?.images;
    },
    start: (options) => ctx.container.start(options),
    exec: (command, options) => ctx.container.exec(command, options),
    destroy: () => ctx.container.destroy(),
    monitor: () => ctx.container.monitor(),
    setInactivityTimeout: (ms) => ctx.container.setInactivityTimeout(ms),
    snapshotContainer: (options) => ctx.container.snapshotContainer(options),
    getTcpPort: (port) => ctx.container.getTcpPort(port),
    route({ kind, protocol, host, props }) {
      const handler = kind === "inject" ? ctx.exports.InjectSecrets({ props }) : ctx.exports.AllowHost({ props });
      if (protocol === "https") ctx.container.interceptOutboundHttps(host, handler);
      else ctx.container.interceptOutboundHttp(host, handler);
    },
  };
}
