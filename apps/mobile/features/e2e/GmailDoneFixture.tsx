import { GmailDoneView } from "../auth/gmailFirst/GmailDone";

/**
 * `/e2e-fixture?screen=gmail-done`: the page Google returns to after a Gmail connects. `&state=messages` (the default)
 * is somebody a Tex link brought, on a phone or a Mac; `computer` the same with no Messages to open, and `computer-done` once they press done; `first` their
 * first Gmail; `late` one that never named itself; `wait` before the Gmail has landed; `inside` somebody who started in Context.
 */
export function GmailDoneFixture({ state = "messages" }: { state?: string }) {
  const first = state === "first";
  const gmails = first || state === "late" ? ["maya@example.com"] : ["maya@example.com", "maya@harbor.example"];
  return (
    <GmailDoneView
      mode={first ? "primary" : "another"}
      address={state === "late" ? null : gmails[gmails.length - 1]}
      settled={state !== "wait"}
      mainEmail="maya@example.com"
      gmails={gmails}
      startedByText
      knowsLine
      fromTex={state !== "inside"}
      hasMessages={!state.startsWith("computer")}
      finished={state === "computer-done"}
      adding={false}
      canAdd
      failed={null}
      onDone={() => {}}
      onAddAnother={() => {}}
    />
  );
}
