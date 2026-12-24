/**
 * Asks sorted in a Lab test chat (SUPA-292, 2026-12-23): the list is the person's real one, read as any read is, and a
 * close, a reopen, a leave or a taught rule is kept in the test chat, so nobody is told, nothing is settled, and "what's left" reads the way it
 * would after a real one. Without this both answered "Done." and the list a turn asked for never came.
 */

const PLACE = "asks";
const KEY = "sorted";
const said = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });

async function sortedIn(gate) {
  const kept = typeof gate?.kvGet === "function" ? await gate.kvGet(PLACE, KEY) : null;
  try {
    return JSON.parse(kept?.body ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** A close or leave done in the test chat, in the real tool's own shape, or refused here; null for the two that only read. */
export async function sandboxAsks(args, gate) {
  const { op, asks, reason, why, seen } = args ?? {};
  if (op === "list" || op === "rules") return null;
  if (op === "teach") {
    const { op: _op, for: _for, ...rule } = args;
    gate.record({ kind: "Note", summary: `asks teach: ${String(rule.name ?? rule.rule ?? "").slice(0, 120)}`, tool: "asks" });
    return said({ saved: true, rule });
  }
  if (op !== "close" && op !== "leave" && op !== "reopen") return { ...said('op is "list", "leave", "close", "reopen", "rules" or "teach".'), isError: true };
  const whole = Array.isArray(asks) && asks.length > 0 && asks.length <= 50 && asks.every((ask) => typeof ask === "string");
  const words = op === "close" ? reason : ((op === "reopen" ? reason : why) ?? "");
  if (!whole || typeof words !== "string" || words.length > 200 || (op === "close" ? words.trim() === "" : op === "leave" && !Number.isSafeInteger(seen))) {
    return { ...said(op === "reopen" ? "reopen takes asks (1 to 50 ids or refs) and may take reason, one line." : op === "close" ? "close takes asks (1 to 50 ids from the list) and reason, one line." : "leave takes asks (1 to 50 ids from the list) and seen (the at that list answered)."), isError: true };
  }
  const sorted = await sortedIn(gate);
  const results = asks.map((ask) => {
    if (op === "reopen") {
      delete sorted[ask];
      return { ask, outcome: "reopened", told: true };
    }
    if (sorted[ask]?.op === "close") return { ask, outcome: op === "close" ? "already" : "not_found", ...(op === "close" ? { told: false } : {}) };
    sorted[ask] = { op, words, at: Date.now() };
    return op === "close" ? { ask, outcome: "closed", told: true } : { ask, outcome: "left" };
  });
  await gate.kvPut?.(PLACE, KEY, { meta: { at: Date.now() }, body: JSON.stringify(sorted) });
  gate.record({ kind: "Other", summary: `asks ${op}: ${asks.length}${words ? `, ${words}` : ""}`, tool: "asks" });
  return said({ results });
}

/** The real list with the test chat's own closes gone from it and its leaves shown. */
export async function asksAfterSandbox(result, gate) {
  const sorted = await sortedIn(gate);
  if (result?.isError === true || Object.keys(sorted).length === 0) return result;
  let list;
  try {
    list = JSON.parse(result.content[0].text);
  } catch {
    return result;
  }
  for (const [name, asks] of Object.entries(list)) {
    if (!Array.isArray(asks)) continue;
    const open = asks.filter((each) => sorted[each?.ask]?.op !== "close");
    if (Number.isSafeInteger(list.counts?.[name])) list.counts[name] -= asks.length - open.length;
    list[name] = open.map((each) => (sorted[each?.ask]?.op === "leave" ? { ...each, looked: { name: "Tex", at: sorted[each.ask].at, why: sorted[each.ask].words || null } } : each));
  }
  return said(list);
}
