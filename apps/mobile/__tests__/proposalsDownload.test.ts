/**
 * Agent proposals in a whole-workspace Download as folders (`features/console/files/proposalsDownload.ts`;
 * the gateway's half is "export includes pending proposals" in `apps/mcp/test/agentProposals.test.mjs`).
 *
 * Sabotage, each confirmed to fail a case here (2026-12-06):
 *  - leave the file out of the entries: the first case fails;
 *  - read a failed door as "none": the second case fails.
 */

import { describe, expect, it } from "@jest/globals";
import { collectProposals, PROPOSALS_PATH } from "../features/console/files/proposalsDownload";

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe("agent proposals in Download as folders", () => {
  it("carries every proposal the door hands back as one file beside the other data Context keeps", async () => {
    const proposals = [
      { id: "p_aaaaaaaaaaaa", path: "projects/menu.md", field: "priority", value: "1", from: "5", state: "pending" },
      { id: "p_bbbbbbbbbbbb", path: "projects/menu.md", field: "owner", value: "@bo", from: "@ada", state: "declined", reason: "No answer" },
    ];
    const outcome = await collectProposals(async () => ({ proposals }));
    expect(outcome.short).toBe(false);
    expect(outcome.entries.map((entry) => entry.path)).toEqual([PROPOSALS_PATH]);
    expect(PROPOSALS_PATH.startsWith(".context/proposals/")).toBe(true);
    expect(JSON.parse(decode(outcome.entries[0].bytes)).proposals).toEqual(proposals);
  });

  it("writes no file when there are none, and says the archive is short when they could not be read", async () => {
    expect(await collectProposals(async () => ({ proposals: [] }))).toEqual({ entries: [], short: false });
    expect(await collectProposals(async () => { throw new Error("offline"); })).toEqual({ entries: [], short: true });
    expect(await collectProposals(async () => ({ error: "forbidden" }))).toEqual({ entries: [], short: true });
  });
});
