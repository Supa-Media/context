import { Fragment, useState } from "react";
import { Pressable, View } from "react-native";
import { RowButton, RowDetail, RowNote, SettingsGroup, SettingsRow } from "../console/settings/rows/SettingsRow";
import { shareChoices, type ChatPerson, type ShareChoice, type VaultChat, type VaultWorkspace } from "./vaultLink";

/**
 * "Who can use it" on an add link (Dev2, 2026-11-12): the people in the chat
 * the link was texted in, picked already when there is one; everyone in a
 * shared workspace, with who in the chat is a member and "Add" beside who
 * isn't; or only the person saving it. Nothing is sent by picking: "Add"
 * invites one person, on its own tap.
 */
export function VaultWhoCanUse({
  chat,
  workspace,
  value,
  onChange,
  onInvite,
  busy,
}: {
  chat: VaultChat | null;
  workspace: VaultWorkspace;
  value: ShareChoice;
  onChange: (next: ShareChoice) => void;
  /** Invites one person in the chat to the workspace, by handle; absent where the page can't. */
  onInvite?: (handle: string) => Promise<"invited" | "already">;
  busy: boolean;
}) {
  const choices = shareChoices(chat, workspace);
  if (choices.length < 2) return null;
  const others = chat?.people.filter((person) => person.status !== "you") ?? [];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Who can use it" testID="vault-who">
      <SettingsGroup title="Who can use it">
        {choices.map((choice) => (
          <Fragment key={choice}>
            <Option
              choice={choice}
              on={value === choice}
              disabled={busy}
              onPress={() => onChange(choice)}
              title={choice === "chat" ? `People in ${chat?.label ?? "this chat"}` : choice === "workspace" ? `Everyone in @${workspace.handle}` : "Only me"}
              detail={
                choice === "chat"
                  ? others.length > 0
                    ? `${others.map((person) => person.name).join(", ")}. Tex signs in for them, and nobody sees the password`
                    : "Tex signs in for them, and nobody sees the password"
                  : choice === "workspace"
                    ? "Every member's Tex and every chat on this workspace, including people who join later"
                    : chat === null
                      ? "Tex uses it only when you ask"
                      : "Tex uses it only when you ask, in any chat, this one included"
              }
            />
            {choice === "workspace" && value === "workspace" && chat !== null ? (
              <Members chat={chat} onInvite={chat.canInvite ? onInvite : undefined} busy={busy} />
            ) : null}
          </Fragment>
        ))}
      </SettingsGroup>
    </View>
  );
}

/** One of the few: a row whose name wears the highlighter once picked. The whole row is the radio. */
function Option({
  choice,
  on,
  disabled,
  onPress,
  title,
  detail,
}: {
  choice: ShareChoice;
  on: boolean;
  disabled: boolean;
  onPress: () => void;
  title: string;
  detail: string;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled }}
      aria-checked={on}
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      testID={`vault-who-${choice}`}
    >
      <SettingsRow icon={choice === "chat" ? "chat" : choice === "workspace" ? "people" : "person"} title={title} value={detail} chosen={on} wrap />
    </Pressable>
  );
}

/** Each person in the chat, whether they are in the workspace, and "Add" beside who isn't. */
function Members({ chat, onInvite, busy }: { chat: VaultChat; onInvite?: (handle: string) => Promise<"invited" | "already">; busy: boolean }) {
  const [sent, setSent] = useState<Record<string, "sending" | "invited" | "failed">>({});
  const missing = chat.people.filter((person) => person.status === "not_member" || person.status === "invited");
  const invite = (handle: string) => {
    if (onInvite === undefined) return;
    setSent((now) => ({ ...now, [handle]: "sending" }));
    onInvite(handle).then(
      () => setSent((now) => ({ ...now, [handle]: "invited" })),
      () => setSent((now) => ({ ...now, [handle]: "failed" })),
    );
  };
  return (
    <View testID="vault-who-members">
      {chat.people.map((person, index) => {
        const state = person.handle === null ? undefined : sent[person.handle];
        return (
          <SettingsRow
            key={`${person.name}-${index}`}
            nested
            title={person.name}
            value={statusWords(person, state)}
            tone={inWorkspace(person) ? "ok" : undefined}
            control={
              person.status === "not_member" && person.handle !== null && onInvite !== undefined && state !== "invited" ? (
                <RowButton
                  label={state === "sending" ? "Adding…" : "Add"}
                  accessibilityLabel={`Add ${person.name} to the workspace`}
                  disabled={busy || state === "sending"}
                  onPress={() => invite(person.handle as string)}
                  testID={`vault-who-add-${person.handle}`}
                />
              ) : undefined
            }
          />
        );
      })}
      {missing.length > 0 ? (
        <RowDetail attached testID="vault-who-missing">
          <RowNote small>{missingLine(missing, onInvite !== undefined)}</RowNote>
        </RowDetail>
      ) : null}
    </View>
  );
}

function inWorkspace(person: ChatPerson): boolean {
  return person.status === "you" || person.status === "member";
}

function statusWords(person: ChatPerson, sent: "sending" | "invited" | "failed" | undefined): string {
  if (sent === "invited") return "Invite sent";
  if (sent === "failed") return "Didn't send";
  if (inWorkspace(person)) return "In workspace";
  return person.status === "invited" ? "Invited to the chat" : "Not in workspace";
}

/** The line under the list: who can't be covered yet, and what Add does. */
export function missingLine(missing: ChatPerson[], canInvite: boolean): string {
  const names = missing.map((person) => person.name);
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const verb = names.length === 1 ? "is" : "are";
  const tail = canInvite ? " Add invites them to join." : " An owner of the workspace can add them.";
  return `${who} ${verb} in this chat but not the workspace, so Tex can't use it for them yet.${tail}`;
}
