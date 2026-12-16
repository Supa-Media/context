// Runs one org-core acceptance fixture (`test/fixtures/org-core/*.json`) against an adapter and returns every
// mismatch, rather than throwing on the first, so a sabotaged model shows which expectations caught it.
//
// A fixture is `{ id, project, about, seed, clients?, steps }`. Each step is `{ op, ...args, expect?, absent?,
// capture? }`:
//   - `expect`: every key listed must deep-equal the result's (keys not listed are not checked);
//   - `absent`: strings that must not appear anywhere in the result (no disclosure of hidden threads or positions);
//   - `capture`: `{ name: "resultKey" }` (or `"refs.0"`) saves a value; a later string "$name" (alone or as an array item) reads it.
// `clients` repeats the whole fixture once per client kind (managed runner, webhook, external MCP...), each on a fresh
// world; the adapter receives the client on every step as `step.client`.
import { isDeepStrictEqual } from "node:util";

function substitute(value, saved) {
  if (typeof value === "string" && value.startsWith("$")) {
    if (!Object.hasOwn(saved, value.slice(1))) throw new Error(`fixture reads ${value} before capturing it`);
    return saved[value.slice(1)];
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, saved));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, saved)]));
  return value;
}

export function runFixture(fixture, adapter) {
  const failures = [];
  for (const client of fixture.clients ?? ["default"]) {
    const world = adapter.create(fixture.seed, client);
    const saved = {};
    fixture.steps.forEach((raw, index) => {
      const { expect, absent, capture, note, ...call } = raw;
      const step = { ...substitute(call, saved), client };
      const where = `${fixture.id} [${client}] step ${index + 1} (${raw.op}${note ? ": " + note : ""})`;
      let result;
      try {
        result = adapter.apply(world, step);
      } catch (error) {
        failures.push(`${where}: threw ${error.message}`);
        return;
      }
      for (const [key, want] of Object.entries(substitute(expect ?? {}, saved))) {
        if (!isDeepStrictEqual(result?.[key], want)) {
          failures.push(`${where}: ${key} is ${JSON.stringify(result?.[key])}, want ${JSON.stringify(want)}`);
        }
      }
      const text = JSON.stringify(result ?? null);
      for (const hidden of absent ?? []) if (text.includes(hidden)) failures.push(`${where}: discloses "${hidden}"`);
      for (const [name, key] of Object.entries(capture ?? {})) saved[name] = key.split(".").reduce((v, k) => v?.[k], result);
    });
  }
  return failures;
}
