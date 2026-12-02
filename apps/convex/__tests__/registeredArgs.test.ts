/**
 * EVERY REGISTERED FUNCTION'S ARGS VALIDATOR IS AN OBJECT.
 *
 * Convex refuses a push whose function takes a top-level union (or any
 * non-object validator) as `args` — "Args validator must be an object or
 * any" — and nothing short of a deploy noticed: `tsc` accepts it and
 * `convex-test` runs it. `signupAlerts.send` reached main that way on
 * 2026-10-03 and failed the staging deploy. This reads what the deploy reads.
 *
 * Sabotage: `signupAlerts.send` with `args: alertValidator` (a union) fails
 * this file.
 */

import { expect, test } from "vitest";

const MODULES = import.meta.glob(["../functions/**/*.ts", "../auth.ts", "../http.ts", "../crons.ts"], {
  eager: true,
}) as Record<string, Record<string, unknown>>;

test("no registered function takes a non-object args validator", () => {
  const bad: string[] = [];
  let checked = 0;
  for (const [path, exports] of Object.entries(MODULES)) {
    for (const [name, value] of Object.entries(exports)) {
      const exportArgs = (value as { exportArgs?: () => string } | null)?.exportArgs;
      if (typeof exportArgs !== "function") continue;
      checked += 1;
      const type = (JSON.parse(exportArgs.call(value)) as { type?: string }).type;
      if (type !== "object" && type !== "any") bad.push(`${path}:${name} (${type})`);
    }
  }
  expect(checked).toBeGreaterThan(100);
  expect(bad).toEqual([]);
});

/**
 * EVERY OBJECT FIELD A REGISTERED FUNCTION'S ARGS OR RETURNS VALIDATOR NAMES IS AN IDENTIFIER.
 *
 * Convex refused staging's and production's push for the splice scan's histogram, keyed "0", "1", "2-5"
 * (2026-12-02, #158 to #166): "Identifiers must start with an alphabetic character or underscore". `tsc` and
 * `convex-test` accept such a key. This walks every object validator the deploy reads, nested ones included.
 *
 * Sabotage: `HISTOGRAM_BUCKETS` keyed "0" again fails this test.
 */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function badFields(validator: unknown, at: string, out: string[]): void {
  if (validator === null || typeof validator !== "object") return;
  const node = validator as { type?: string; value?: unknown; keys?: unknown; values?: unknown };
  if (node.type === "object" && node.value !== null && typeof node.value === "object") {
    for (const [key, field] of Object.entries(node.value as Record<string, { fieldType?: unknown }>)) {
      if (!IDENTIFIER.test(key)) out.push(`${at}.${key}`);
      badFields(field?.fieldType, `${at}.${key}`, out);
    }
    return;
  }
  if (Array.isArray(node.value)) node.value.forEach((member, index) => badFields(member, `${at}|${index}`, out));
  else badFields(node.value, `${at}[]`, out);
  badFields(node.values, `${at}{}`, out);
}

test("no registered function's validator names a field Convex refuses", () => {
  const bad: string[] = [];
  let checked = 0;
  for (const [path, exports] of Object.entries(MODULES)) {
    for (const [name, value] of Object.entries(exports)) {
      for (const which of ["exportArgs", "exportReturns"] as const) {
        const read = (value as Record<string, unknown> | null)?.[which];
        if (typeof read !== "function") continue;
        checked += 1;
        const text = read.call(value) as string;
        if (typeof text !== "string") continue;
        badFields(JSON.parse(text), `${path}:${name}:${which}`, bad);
      }
    }
  }
  expect(checked).toBeGreaterThan(100);
  expect(bad).toEqual([]);
});
