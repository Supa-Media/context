import { useState, type ReactNode } from "react";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowButton, FlowGroup, FlowNote, FlowStep } from "../../flow/Flow";
import { AGENT_NAMES, GUIDE_STEPS, type SetupAgent } from "../guides";
import type { BringView } from "../guideState";
import type { BringTopic } from "../bring";
import type { CheckItem } from "./parts";
import { StepIllustration } from "./Illustrations";
import { GuideFrame } from "./GuideFrame";
import { B, CheckRow, PromptRow, Tips, TopicPicker, WrittenList } from "./parts";

/**
 * The last step: bring over what the agent knows, and watch it arrive.
 *
 * Four faces of one screen — pick what to include; the notes landing, with
 * the rows changing as the agent reads and writes; stalled, with what to try;
 * and finished, with every note it wrote. It is the last step, not a gate: the
 * connection already works once signed in, so every face of it has a way out
 * that marks the guide done.
 */
export function BringStep({
  agent,
  slug,
  view,
  prompt,
  copied,
  topics,
  onToggleTopic,
  onCopyAndOpen,
  onCopyAgain,
  onBack,
  onClose,
  onFinish,
  onOpenNote,
  onOtherAgent,
  onRunAgain,
}: {
  agent: SetupAgent;
  slug: string;
  view: BringView;
  prompt: string;
  /** What the last copy said: `false` shows the prompt to copy by hand. */
  copied: boolean | null;
  topics: readonly BringTopic[];
  onToggleTopic: (topic: BringTopic) => void;
  onCopyAndOpen: () => void;
  onCopyAgain: () => void;
  onBack: () => void;
  onClose: () => void;
  onFinish: () => void;
  onOpenNote?: (path: string) => void;
  /** "Connect ChatGPT too", when the other one is not connected yet. */
  onOtherAgent?: () => void;
  onRunAgain: () => void;
}) {
  const name = AGENT_NAMES[agent];
  const of = GUIDE_STEPS[agent].length;
  const [seeing, setSeeing] = useState(false);
  const picture = <StepIllustration agent={agent} step="bring" slug={slug} />;
  const skip = <FlowButton label="Skip" accessibilityLabel="Skip for now" onPress={onFinish} testID="agent-setup-skip" />;
  const finish = <FlowButton kind="primary" label="Finish" onPress={onFinish} testID="agent-setup-finish" />;
  const title = `Bring over what ${name} knows`;

  if (view.kind === "pick") {
    return (
      <GuideFrame
        key="pick"
        title={title}
        count={[of, of]}
        picture={picture}
        onBack={onBack}
        onClose={onClose}
        rows={
          <>
            <SettingsRow
              icon="note"
              title="The prompt"
              value={`You paste it into a new chat${agent === "chatgpt" ? " with Context on" : ""}`}
              control={
                <RowButton
                  label={seeing ? "Close" : "Read"}
                  accessibilityLabel={seeing ? "Close the prompt" : "See the prompt"}
                  expanded={seeing}
                  onPress={() => setSeeing((now) => !now)}
                  testID="agent-setup-see-prompt"
                />
              }
            />
            {seeing ? (
              <RowDetail>
                <RowNote>{prompt}</RowNote>
              </RowDetail>
            ) : null}
          </>
        }
        foot={
          <>
            {skip}
            <FlowButton kind="primary" label="Copy and open" accessibilityLabel={`Copy the prompt and open ${name}`} onPress={onCopyAndOpen} testID="agent-setup-copy-open" />
          </>
        }
      >
        <TopicPicker topics={topics} onToggle={onToggleTopic} />
      </GuideFrame>
    );
  }

  if (view.kind === "done" || view.kind === "little") {
    const little = view.kind === "little";
    const count = view.written.length;
    return (
      <GuideFrame
        key="done"
        title={little ? `${name} is connected` : `${name} is set up`}
        onClose={onClose}
        foot={
          <>
            {little ? (
              <FlowButton label="Run it again" accessibilityLabel="Run the prompt again" onPress={onRunAgain} testID="agent-setup-run-again" />
            ) : onOtherAgent ? (
              <FlowButton
                label={agent === "claude" ? "Add ChatGPT" : "Add Claude"}
                accessibilityLabel={`Connect ${agent === "claude" ? "ChatGPT" : "Claude"} too`}
                onPress={onOtherAgent}
                testID="agent-setup-other"
              />
            ) : null}
            {finish}
          </>
        }
      >
        <FlowGroup>
          {little ? (
            <SettingsRow
              icon="note"
              title="It didn't have much to bring over yet"
              value={agent === "claude" ? "Usually Claude's memory is off" : "ChatGPT only remembers past chats when its memory is on"}
              wrap
            />
          ) : (
            <SettingsRow icon="note" title={`It wrote ${count === 1 ? "1 note" : `${count} notes`}`} value="Nothing you already had was changed" />
          )}
          {little ? (
            <SettingsRow
              icon="book"
              title="Turn on Memory"
              value={agent === "claude" ? "In Claude: Settings › Capabilities › Memory" : "In ChatGPT: Settings › Personalization › Memory"}
              wrap
            />
          ) : null}
        </FlowGroup>
        <WrittenList notes={view.written} onOpen={onOpenNote} testID="agent-setup-written" />
      </GuideFrame>
    );
  }

  // Live: the prompt is out, and the page is watching.
  const { state, signedIn, reads, written } = view;
  const signedInRow: CheckItem = signedIn
    ? { tone: "ok", title: `Signed in to @${slug}` }
    : { tone: "bad", title: `${name} isn't signed in to @${slug}`, sub: "Go back a step and connect it again" };
  const readRow: CheckItem =
    state.kind === "stalled-nothing"
      ? { tone: "warn", title: `Nothing from ${name} yet`, sub: "Three minutes since you copied the prompt" }
      : reads > 0 || written.length > 0
        ? { tone: "ok", title: "Read your notes" }
        : { tone: "wait", title: `Read by ${name}`, sub: "Notes appear here as it writes them" };
  const writeRow: CheckItem =
    written.length > 0
      ? {
          tone: "wait",
          title: "Writing notes",
          sub: `${written.length} so far. ${agent === "claude" ? "Claude" : "ChatGPT"} may still be writing`,
        }
      : state.kind === "stalled-no-write"
        ? agent === "claude"
          ? { tone: "warn", title: "Nothing written yet", sub: "Claude may be asking to use Context in the chat" }
          : { tone: "bad", title: "ChatGPT hasn't written anything", sub: "If Deny was pressed, send the prompt again and press Confirm this time" }
        : { tone: "todo", title: "Write notes" };
  const stalled = state.kind === "stalled-nothing" || state.kind === "stalled-no-write";
  // Once a note has landed the connection is proven, so Finish is offered
  // while the agent may still be writing; anything later still lands.
  const arrived = written.length > 0;
  const copyAgain = <FlowButton label="Copy again" accessibilityLabel="Copy the prompt again" onPress={onCopyAgain} testID="agent-setup-copy-again" />;

  return (
    <GuideFrame
      key="live"
      title={title}
      count={[of, of]}
      picture={picture}
      onBack={onBack}
      onClose={onClose}
      foot={
        <>
          {arrived ? null : skip}
          {copyAgain}
          {arrived ? finish : null}
        </>
      }
    >
      <FlowGroup>
        {agent === "claude" ? (
          <FlowStep n={1}>
            Paste the prompt into a <B>new</B> Claude chat
          </FlowStep>
        ) : (
          <>
            <FlowStep n={1}>
              In a <B>new</B> chat, switch Context on from <B>+</B> under the message box
            </FlowStep>
            <FlowStep n={2}>Paste the prompt</FlowStep>
          </>
        )}
        {agent === "claude" ? (
          <FlowStep n={2}>
            If it asks to use Context, press <B>Always allow</B>
          </FlowStep>
        ) : (
          <FlowStep n={3}>
            Press <B>Confirm</B> on each note
          </FlowStep>
        )}
      </FlowGroup>
      <FlowGroup title="So far" testID="agent-setup-bring">
        {[
          { ...signedInRow, icon: "person" as const },
          { ...readRow, icon: "note" as const },
          { ...writeRow, icon: "pencil" as const },
        ].map((item) => (
          <CheckRow key={item.icon} item={item} />
        ))}
      </FlowGroup>
      <WrittenList notes={written} onOpen={onOpenNote} testID="agent-setup-written" />
      {stalled ? <Tips items={tipsFor(agent, state.kind)} /> : null}
      {copied === false ? (
        <>
          <FlowNote tone="warn">Couldn't copy it for you. Select the prompt and copy it by hand.</FlowNote>
          <FlowGroup>
            <PromptRow title="The prompt" text={prompt} copyLabel="Copy the prompt" />
          </FlowGroup>
        </>
      ) : null}
    </GuideFrame>
  );
}

function tipsFor(agent: SetupAgent, kind: "stalled-nothing" | "stalled-no-write"): ReactNode[] {
  const connectorsOn =
    agent === "claude" ? (
      <>
        Check Context is on: <B>+</B> under the message box, then <B>Connectors</B>.
      </>
    ) : (
      <>
        Check Context is on: <B>+</B> under the message box, then <B>Context</B>.
      </>
    );
  if (kind === "stalled-no-write") {
    return [
      agent === "claude" ? (
        <>
          In the chat, reply <B>Go ahead</B>, or press <B>Always allow</B> if Claude is asking.
        </>
      ) : (
        <>
          In the chat, reply <B>Go ahead</B> and press <B>Confirm</B> on each note.
        </>
      ),
      connectorsOn,
      "Paste the prompt again in a new chat.",
    ];
  }
  return [
    <>
      Start a <B>new</B> chat. Chats opened before you connected don't see Context.
    </>,
    connectorsOn,
    "Using the phone app? Close it fully and open it again.",
  ];
}
