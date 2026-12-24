/**
 * The live path to the person's own Mac. A PLACEHOLDER with the agreed shape until "Read iMessages from a connected
 * laptop" lands the socket (SUPA-345): with no `MAC_LINK` binding, which no deployment has, every Mac is offline.
 *
 * `askMac` answers `{ ok: true, value }` or `{ ok: false, code, message? }` and never asks twice. `offline` means the
 * request never reached the Mac; any other failure may have.
 */

export async function macState(store) {
  const mac = store?.texts?.mac;
  return mac ? await mac.state() : { online: false, name: null, ops: [] };
}

export async function askMac(store, { op, args, timeoutMs, device }) {
  const mac = store?.texts?.mac;
  return mac ? await mac.ask({ op, args, timeoutMs, device }) : { ok: false, code: "offline" };
}
