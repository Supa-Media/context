/**
 * @jest-environment jsdom
 */

/**
 * A meeting's note with Context's part of it (`features/meetings/host/MeetingNoteFrame.tsx`): every test of today's runs on
 * it as well, and the two are compared whole, with the line of facts that draws Resume (SUPA-543).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.mock("../../../features/meetings/page/MeetingNoteFrame", () => ({
  ...jest.requireActual<object>("../../../features/meetings/page/MeetingNoteFrame"),
  MeetingNoteFrame: (props: never) => (require("react") as typeof import("react")).createElement((require("../../../features/meetings/host/MeetingNoteFrame") as { MeetingNoteFrame: () => null }).MeetingNoteFrame, props),
}));

// First, for what it stands in for the router and the controller.
import "../../meetingNoteFrame.test";
