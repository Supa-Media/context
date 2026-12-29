import { meetingQuestion, overlayAction } from "../features/meetings/overlay";

test("Tex gets this meeting and all speech, with a separately marked interim result", () => {
  const transcript = "first ".repeat(1000) + "last";
  const result = meetingQuestion("What next?", "Launch", ["Sam"], transcript, "Friday");
  expect(result.text).toBe("What next?");
  expect(result.selection).toContain("currently in a meeting");
  expect(result.selection.length).toBeLessThanOrEqual(2000);
  expect(result.attachment).toContain(transcript);
  expect(result.attachment).toContain("Friday");
  expect(result.attachment).toContain("Sam");
  expect(meetingQuestion("Next?", "Other", [], "", "").attachment).not.toContain("Friday");
});

test("only the current widget controls the session and only a click can start", () => {
  expect(overlayAction({ id: "old", action: "stop" }, "new")).toBeNull();
  expect(overlayAction({ id: "new", action: "start" }, "new")).toBeNull();
  expect(overlayAction({ id: "", action: "start" }, "")).toEqual({ action: "start" });
  expect(overlayAction({ id: "new", action: "ask", text: "  " }, "new")).toBeNull();
  expect(overlayAction({ id: "new", action: "ask", text: " Next? " }, "new")).toEqual({ action: "ask", text: "Next?" });
});
