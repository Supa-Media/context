import { Fragment, type ReactNode } from "react";
import { Text as Inline, View } from "react-native";
import type { SettingsIconName } from "../../console/settings/rows/settingsDrawings";
import { StatusWords, type StatusTone } from "../../design/components/StatusWords";
import { Switch } from "../../design/components/Switch";
import { useCopy } from "../../design/useCopy";
import { CopiedTick } from "../../design/components/CopiedTick";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../../console/settings/rows/SettingsRow";
import { FlowGroup, FlowStep } from "../../flow/Flow";
import { notePlace, noteTitle, type WrittenNote } from "../checks";
import { BRING_TOPICS, type BringTopic } from "../bring";

/**
 * The guide's small parts, all of them the settings rows: a value to copy, a
 * paragraph to paste, what the guide has seen for itself, and the notes an
 * agent wrote.
 */

/*
  The inline pieces are React Native's own `Text`, not the design one: that
  applies the body variant's size, and a word set inside a sentence has to take
  the sentence's size, not its own.
*/
export function B({ children }: { children: ReactNode }) {
  return <Inline style={BOLD}>{children}</Inline>;
}

/** `Settings › General`, the way a menu path reads. */
export function MenuPath({ parts }: { parts: readonly string[] }) {
  return (
    <Inline style={BOLD}>
      {parts.map((part, index) => (
        <Fragment key={part}>
          {index > 0 ? " › " : null}
          {part}
        </Fragment>
      ))}
    </Inline>
  );
}

const BOLD = { fontWeight: "600" } as const;

/** One value for a box in the other app, with its own Copy. */
export function CopyRow({ label, value, icon = "link", testID }: { label: string; value: string; icon?: "link" | "pencil"; testID?: string }) {
  const copy = useCopy(value);
  return <SettingsRow icon={icon} title={label} value={value} control={<RowButton label={copy.label} leading={<CopiedTick on={copy.copied} />} accessibilityLabel={`Copy ${label}`} onPress={copy.copy} testID={testID} />} />;
}

/** A paragraph to paste somewhere, in full, under the row that copies it. */
export function PromptRow({ title, note, text, copyLabel, testID }: { title: string; note?: string; text: string; copyLabel: string; testID?: string }) {
  const copy = useCopy(text);
  return (
    <>
      <SettingsRow icon="note" title={title} value={note} control={<RowButton label={copy.label} leading={<CopiedTick on={copy.copied} />} accessibilityLabel={copyLabel} onPress={copy.copy} testID={testID} />} />
      <RowDetail>
        <RowNote>{text}</RowNote>
      </RowDetail>
    </>
  );
}

export type CheckTone = "ok" | "wait" | "todo" | "warn" | "bad";

export interface CheckItem {
  tone: CheckTone;
  title: string;
  sub?: string;
  icon?: SettingsIconName;
}

const CHECK_WORDS: Record<Exclude<CheckTone, "todo">, { tone: StatusTone; word: string }> = {
  ok: { tone: "ok", word: "Done" },
  wait: { tone: "waiting", word: "Waiting" },
  warn: { tone: "waiting", word: "Not yet" },
  bad: { tone: "blocked", word: "Stopped" },
};

/** What the guide has seen for itself. Announced as it changes. */
export function CheckRow({ item, agent, testID }: { item: CheckItem; agent?: "claude" | "openai"; testID?: string }) {
  return (
    <View role="status" aria-live="polite">
      <SettingsRow
        {...(agent === undefined ? { icon: item.icon ?? "clock" } : { logo: agent })}
        title={item.title}
        value={item.sub}
        wrap
        testID={testID}
        control={item.tone === "todo" ? null : <StatusWords tone={CHECK_WORDS[item.tone].tone}>{CHECK_WORDS[item.tone].word}</StatusWords>}
      />
    </View>
  );
}

/** The notes an agent wrote, newest last; each opens the note. */
export function WrittenList({ notes, onOpen, testID }: { notes: readonly WrittenNote[]; onOpen?: (path: string) => void; testID?: string }) {
  if (notes.length === 0) return null;
  return (
    <FlowGroup title="Notes it wrote" testID={testID}>
      {notes.map((note) => (
        <SettingsRow
          key={note.path}
          icon="note"
          title={noteTitle(note.path)}
          value={notePlace(note.path)}
          control={onOpen === undefined ? null : <RowButton label="Open" accessibilityLabel={`Open ${noteTitle(note.path)}`} onPress={() => onOpen(note.path)} />}
        />
      ))}
    </FlowGroup>
  );
}

/** "Still stuck?" and what to try, in order. */
export function Tips({ items }: { items: readonly ReactNode[] }) {
  return (
    <FlowGroup title="Still stuck?">
      {items.map((item, index) => (
        <FlowStep key={index} n={index + 1}>
          {item}
        </FlowStep>
      ))}
    </FlowGroup>
  );
}

const TOPIC_ICON = { work: "folder", people: "people", style: "pencil", personal: "home" } as const satisfies Record<BringTopic, string>;

/** The four things to bring over, each on or off. */
export function TopicPicker({ topics, onToggle }: { topics: readonly BringTopic[]; onToggle: (topic: BringTopic) => void }) {
  return (
    <FlowGroup>
      {BRING_TOPICS.map((row) => (
        <SettingsRow
          key={row.key}
          icon={TOPIC_ICON[row.key]}
          title={row.label}
          value={row.sub}
          control={<Switch value={topics.includes(row.key)} onValueChange={() => onToggle(row.key)} label={row.label} testID={`agent-setup-topic-${row.key}`} />}
        />
      ))}
    </FlowGroup>
  );
}
