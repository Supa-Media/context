/**
 * @jest-environment jsdom
 */

/** Joining from the calendar through Context's part of starting a meeting: today's tests of it, run on the new one (SUPA-543). */
import { jest } from "@jest/globals";

jest.mock("../../../features/meetings/useMeetingFlow", () => ({
  ...jest.requireActual<object>("../../../features/meetings/useMeetingFlow"),
  useMeetingFlow: (input: never) => (require("../../../features/meetings/host/useMeetingFlow") as { useMeetingFlow: (input: never) => unknown }).useMeetingFlow(input),
}));

require("../../meetingsJoin.test");
