import type { ReactNode } from "react";
import { Linking } from "react-native";
import { MCP_ENDPOINT } from "../../console/placeholderData";
import { RowButton, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowButton, FlowGroup, FlowNote, FlowStep } from "../../flow/Flow";
import { CLAUDE_CUSTOM_INSTRUCTION } from "../../onboarding/agents";
import { AGENT_LINKS, AGENT_NAMES, CLAUDE_ALLOW_LINK, GUIDE_STEPS, STICK_FIELD, type SetupAgent, type StepKey } from "../guides";
import type { SigninState } from "../guideState";
import { StepIllustration } from "./Illustrations";
import { GuideFrame } from "./GuideFrame";
import { B, CheckRow, CopyRow, MenuPath, PromptRow } from "./parts";

export interface StepProps {
  agent: SetupAgent;
  slug: string;
  step: number;
  onBack: () => void;
  onNext: () => void;
  onClose: () => void;
  /** Leave this guide for the other agent's — the free-plan way out of ChatGPT's. */
  onSwitchAgent: () => void;
}

function open(url: string) {
  void Linking.openURL(url).catch(() => {});
}

/** What one step says. */
interface StepBody {
  title: string;
  steps: ReactNode;
  /** Values to copy, under a name of their own. */
  copy?: ReactNode;
  /** What is being waited for, over "See each step". */
  rows?: ReactNode;
  note?: ReactNode;
  /** Rows for a wait that has gone on too long. */
  help?: ReactNode;
  /** The other app's own page, opened beside this one. */
  link?: { label: string; accessibilityLabel: string; url: string; testID: string };
  /** `null` where nothing is pressed: the grant arriving moves the page on. */
  next: string | null;
}

/**
 * Steps one to four: getting Context into the other app, signing in, and the
 * standing instruction that makes it stick. Every menu path is the other
 * product's own label, because that is what somebody is looking for.
 */
export function ConnectStep(props: StepProps & { signin: SigninState }) {
  const { agent, slug, step, onBack, onNext, onClose } = props;
  const key: StepKey = GUIDE_STEPS[agent][step]!;
  const body = bodyOf(key, props);
  const link = body.link;
  return (
    <GuideFrame
      key={key}
      title={body.title}
      count={[step + 1, GUIDE_STEPS[agent].length]}
      picture={<StepIllustration agent={agent} step={key} slug={slug} />}
      {...(step > 0 ? { onBack } : {})}
      onClose={onClose}
      rows={body.rows}
      foot={
        body.next === null ? null : (
          <>
            {link === undefined ? null : (
              <FlowButton label={link.label} accessibilityLabel={link.accessibilityLabel} onPress={() => open(link.url)} testID={link.testID} />
            )}
            <FlowButton kind="primary" label={body.next} onPress={onNext} testID="agent-setup-next" />
          </>
        )
      }
    >
      <FlowGroup>{body.steps}</FlowGroup>
      {body.copy}
      {body.help === undefined ? null : <FlowGroup title="Still waiting?">{body.help}</FlowGroup>}
      {body.note === undefined ? null : <FlowNote>{body.note}</FlowNote>}
    </GuideFrame>
  );
}

function bodyOf(key: StepKey, { agent, slug, signin, onSwitchAgent }: StepProps & { signin: SigninState }): StepBody {
  const link = AGENT_LINKS[agent];
  const name = AGENT_NAMES[agent];
  const openApp = { label: `Open ${name}`, accessibilityLabel: link.label, url: link.settings, testID: "agent-setup-open-link" };
  switch (key) {
    case "open":
      return {
        title: "Open Claude's settings",
        next: "I'm there",
        link: openApp,
        steps: (
          <>
            <FlowStep n={1} value="On a phone, use claude.ai in your browser">
              Open Claude
            </FlowStep>
            <FlowStep n={2}>
              Go to <MenuPath parts={["Settings", "Connectors"]} />
            </FlowStep>
          </>
        ),
      };
    case "add":
      return {
        title: "Add Context to Claude",
        next: "I've added it",
        steps: (
          <>
            <FlowStep n={1} value="Not there? On a Team or Enterprise plan, an admin allows it first">
              Press <B>Add custom connector</B>
            </FlowStep>
            <FlowStep n={2}>Fill in the two boxes below</FlowStep>
            <FlowStep n={3}>
              Press <B>Add</B>
            </FlowStep>
          </>
        ),
        copy: <TwoBoxes address="Remote MCP server URL" />,
      };
    case "create":
      return {
        title: "Add Context to ChatGPT",
        next: "I've created it",
        link: openApp,
        steps: (
          <>
            <FlowStep n={1} value="On a computer">
              Open <B>chatgpt.com/plugins</B>
            </FlowStep>
            <FlowStep n={2}>
              Press <B>Add</B>, then <B>Add custom MCP server</B>
            </FlowStep>
            <FlowStep n={3}>Fill in the two boxes below</FlowStep>
            <FlowStep n={4}>
              Set <B>Authentication</B> to <B>OAuth</B> and tick the box that says you understand
            </FlowStep>
            <FlowStep n={5} value="The Context sign-in opens next">
              Press <B>Create</B>
            </FlowStep>
          </>
        ),
        copy: <TwoBoxes address="MCP server URL" />,
        rows: (
          <SettingsRow
            logo="claude"
            title="On another ChatGPT plan?"
            value="OpenAI's help page lists custom servers only for Business and Enterprise/Edu. Claude's free plan works, with one custom connector"
            wrap
            control={<RowButton label="Use Claude" accessibilityLabel="Set up Claude instead" onPress={onSwitchAgent} testID="agent-setup-switch" />}
          />
        ),
      };
    case "signin":
      return {
        title: `Sign in from ${name}`,
        next: null,
        steps: (
          <>
            {agent === "claude" ? (
              <FlowStep n={1}>
                In Claude, press <B>Connect</B> next to Context
              </FlowStep>
            ) : (
              <FlowStep n={1}>ChatGPT opens a Context window</FlowStep>
            )}
            <FlowStep n={2}>
              Check the window says <B>@{slug}</B>
            </FlowStep>
            <FlowStep n={3}>
              Press <B>Allow</B>
            </FlowStep>
          </>
        ),
        rows: (
          <CheckRow
            agent={agent === "claude" ? "claude" : "openai"}
            testID="agent-setup-signin"
            item={
              signin === "slow"
                ? { tone: "warn", title: `${name} hasn't signed in yet`, sub: "The window may have been closed, or Don't allow pressed" }
                : { tone: "wait", title: name, sub: "This page moves on by itself" }
            }
          />
        ),
        // Tips only once a try has failed (the text cut, Dev, 2026-12-22).
        ...(signin === "slow"
          ? {
              help: (
                <>
                  <SettingsRow
                    icon="search"
                    title="No window?"
                    value={agent === "claude" ? "Allow pop-ups for claude.ai, then press Connect again" : "On chatgpt.com/plugins, open Personal, choose Context, press Connect"}
                    wrap
                  />
                  {agent === "claude" ? <SettingsRow icon="person" title="Wrong Context account?" value="Sign out in that window first" wrap /> : null}
                </>
              ),
            }
          : {}),
      };
    case "allow":
      return {
        title: "Let Claude use Context without asking",
        next: "Both are set",
        link: { label: "Open Claude", accessibilityLabel: "Open Connectors in Claude", url: CLAUDE_ALLOW_LINK, testID: "agent-setup-open-allow" },
        steps: (
          <>
            <FlowStep n={1}>
              In <MenuPath parts={["Settings", "Connectors"]} />, open <B>Context</B>
            </FlowStep>
            <FlowStep n={2}>
              Set <B>Read-only tools</B> to <B>Always allow</B>
            </FlowStep>
            <FlowStep n={3} value="Otherwise it asks before every note. You can change this back">
              Set <B>Write/delete tools</B> to <B>Always allow</B>
            </FlowStep>
          </>
        ),
      };
    case "stick": {
      const field = STICK_FIELD[agent];
      return {
        title: "Make it stick",
        next: "It's saved",
        link: { label: `Open ${name}`, accessibilityLabel: field.label, url: field.link, testID: "agent-setup-open-stick" },
        steps: (
          <>
            <FlowStep n={1}>
              Go to <MenuPath parts={field.path} />
            </FlowStep>
            <FlowStep n={2} value={agent === "claude" ? "Already have some? Add this on a new line" : "Word for word"}>
              Paste the instruction into <B>{field.field}</B>
            </FlowStep>
            <FlowStep n={3}>Save</FlowStep>
          </>
        ),
        copy: (
          <FlowGroup>
            <PromptRow title="The instruction" text={CLAUDE_CUSTOM_INSTRUCTION} copyLabel="Copy the instruction" testID="agent-setup-copy-instruction" />
          </FlowGroup>
        ),
        ...(agent === "chatgpt" ? { note: "ChatGPT only uses Context in chats where you switch it on, from + under the message box." } : {}),
      };
    }
    case "bring":
      throw new Error("The bring step is drawn by BringStep");
  }
}

/** The two values every app asks for. */
function TwoBoxes({ address }: { address: string }) {
  return (
    <FlowGroup title="The two boxes">
      <CopyRow icon="pencil" label="Name" value="Context" />
      <CopyRow label={address} value={MCP_ENDPOINT} testID="agent-setup-copy-url" />
    </FlowGroup>
  );
}
