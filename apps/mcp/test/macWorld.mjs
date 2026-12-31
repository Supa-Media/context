/**
 * A person's Mac connected to their workspace object, for tests: the real
 * socket module and the real `ws.mac.*` calls over fake sockets, with a Mac
 * that answers by handler the way the Rust link does. Nothing here reads or
 * sends a real message.
 */
import { MAC_HEADER, macSockets, serveMacCall } from "../src/workspaceStore/macSockets.js";
import { macLinkFor } from "../src/communications/macLink.js";
import { fakeSocket, sqlite } from "./machineWorld.mjs";

export const MAC_WORKSPACE = "ws_mac";

export function macWorld({ clock = { at: 1_793_770_000_000 } } = {}) {
  const accepted = [];
  const timers = new Map();
  let nextTimer = 1;
  const state = {
    acceptWebSocket: (ws) => accepted.push(ws),
    getWebSockets: () => accepted.filter((ws) => ws.readyState === 1),
  };
  const sockets = macSockets(state, sqlite(), {
    now: () => clock.at,
    pair: () => [fakeSocket(), fakeSocket()],
    upgraded: () => ({ status: 101 }),
    schedule: (fn, ms) => (timers.set(nextTimer, { fn, at: clock.at + ms }), nextTimer++),
    cancel: (timer) => timers.delete(timer),
  });
  const calls = [];
  /** The Durable Object's stub, as the gateway sees it: `ws.mac.*` calls only. */
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: (name) => ({
        fetch: async (request) => {
          const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call")));
          const fields = await request.json();
          calls.push({ name, op, fields });
          return await serveMacCall({ macSockets: sockets }, op, fields);
        },
      }),
    },
  };

  const world = {
    clock,
    sockets,
    accepted,
    calls,
    env,
    /** A store cleared for texts, as `http/requestStore.js` builds it. */
    store: { texts: Object.freeze({ cleared: true, reader: "Claude", mac: macLinkFor(env, MAC_WORKSPACE) }) },
    /** A socket the gateway's route cleared, before its hello. */
    open({ grantId = "grant_mac", deadline = clock.at + 60 * 60 * 1000 } = {}) {
      const response = sockets.accept({ headers: new Headers({ [MAC_HEADER]: JSON.stringify({ grantId, deadline }) }) });
      return { response, server: response.status === 101 ? accepted.at(-1) : null };
    },
    say: (server, frame) => sockets.message(server, typeof frame === "string" ? frame : JSON.stringify(frame)),
    /**
     * A connected Mac. `handlers` is op → `async (args) => value`; one that
     * throws `{ code, message }` answers that refusal. `asleep: true` never
     * answers a knock; `silent: true` takes an ask and never answers it.
     */
    connect(handlers = {}, { device = "device-one", name = "Test computer", grantId, asleep = false, silent = false } = {}) {
      const { server } = world.open({ grantId });
      const mac = { server, asks: [], knocks: 0 };
      const record = server.send.bind(server);
      server.send = (raw) => {
        record(raw);
        const frame = JSON.parse(raw);
        if (frame.type === "knock") {
          mac.knocks += 1;
          if (!asleep) queueMicrotask(() => world.say(server, { type: "here", id: frame.id }));
        }
        if (frame.type === "ask") {
          mac.asks.push({ op: frame.op, args: frame.args, timeoutMs: frame.timeoutMs });
          if (silent) return;
          Promise.resolve()
            .then(() => handlers[frame.op](frame.args))
            .then(
              (value) => world.say(server, { type: "answer", id: frame.id, ok: true, value }),
              (error) => world.say(server, { type: "answer", id: frame.id, ok: false, code: error.code, message: error.message }),
            );
        }
      };
      world.say(server, { type: "hello", device, name, ops: Object.keys(handlers) });
      return mac;
    },
    /** Moves the clock and fires what came due. */
    async pass(ms) {
      await new Promise((resolve) => setImmediate(resolve));
      clock.at += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > clock.at) continue;
        timers.delete(id);
        timer.fn();
      }
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
  return world;
}
