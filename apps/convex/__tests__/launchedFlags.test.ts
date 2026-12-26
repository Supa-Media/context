/**
 * @jest-environment node
 *
 * A launched flag an earlier app update still asks about stays on for everybody (`LAUNCHED_FLAGS_OLD_APPS_ASK`).
 * Sabotage (temporary local edit, reverted): dropping the loop over the list in `flagsFor` fails the first test.
 */

import { expect, test } from "vitest";
import { FLAGS, LAUNCHED_FLAGS_OLD_APPS_ASK } from "@context/shared/src/flags.cjs";
import { api } from "../_generated/api";
import { tester, user } from "./noteIds/noteIds.helpers";
import { withSession } from "./session.helpers";

test("a signed-in person with no console row is told they have phone alerts", async () => {
  const t = tester();
  const ada = await user(t, "ada@example.com");
  expect(await withSession(t, ada).query(api.functions.featureFlags.myFlags, {})).toContain("mobile.message-alerts");
});

test("a launched id is no longer a flag, so no code can read it", () => {
  expect(LAUNCHED_FLAGS_OLD_APPS_ASK.filter((id) => id in FLAGS)).toEqual([]);
});
