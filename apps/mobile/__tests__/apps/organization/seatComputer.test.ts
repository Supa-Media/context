import { describe, expect, test } from "@jest/globals";
import { runModeChange, runModeOf } from "../../../../../packages/organization/screens/settings/seatSettings";
describe("the seat settings", () => {
  test("a bot on a computer is one Context runs", () => {
    const props = { harness: "claude-code", runs_on: "computer", computer: "m-studio" };
    expect(runModeOf(props)).toBe("managed");
    // Choosing "Context runs it" again never moves it off its computer into the cloud.
    expect(runModeChange(props, "managed")).toEqual({ fields: {} });
    // Leaving for a timer takes its computer line with it.
    expect(runModeChange(props, "loop")).toEqual({ fields: { runs_on: "self-hosted", computer: null, runtime: "loop" } });
  });
});
