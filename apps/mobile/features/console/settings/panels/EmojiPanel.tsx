/**
 * Settings › Emoji: this workspace's own emoji, with Add, Rename and Remove.
 *
 * Reads and changes them through the console's `CustomEmojiProvider`, the
 * same one the editor's `:` menu uses, so adding one here and adding one from
 * a note are the same act. Absent a provider (the landing page's demo) the
 * panel says there is nothing to show rather than drawing an empty list.
 */

import { useEffect, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { CUSTOM_EMOJI_NAME } from "@context/shared";

import { TextField } from "../../../design/components/Input";
import { useCustomEmoji, type CustomEmojiValue } from "../../emoji/context";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel } from "../sections";

export function EmojiPanel() {
  const emoji = useCustomEmoji();
  const [problem, setProblem] = useState<string | null>(null);
  const names = emoji?.names ?? null;
  return (
    <SettingsPage title={settingsSectionLabel("emoji")}>
      <SettingsGroup>
        {emoji === null ? (
          <SettingsRow icon="smile" title="No workspace is open" />
        ) : (
          <>
            {names === null ? <SettingsRow icon="smile" title="Loading" /> : null}
            {names?.length === 0 && emoji.openAdd === undefined ? <SettingsRow icon="smile" title="None yet" /> : null}
            {(names ?? []).map((name) => (
              <EmojiRow key={name} name={name} emoji={emoji} onProblem={setProblem} />
            ))}
            {emoji.openAdd === undefined ? null : (
              <SettingsRow
                icon="smile"
                title="New emoji"
                control={<RowButton label="Add" accessibilityLabel="Add emoji" onPress={() => void emoji.openAdd?.({ query: "", tab: "upload" })} testID="emoji-add" />}
              />
            )}
            {problem === null ? null : <RowProblem>{problem}</RowProblem>}
          </>
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}

function EmojiRow({
  name,
  emoji,
  onProblem,
}: {
  name: string;
  emoji: CustomEmojiValue;
  onProblem: (problem: string | null) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void emoji.load(name).then((next) => live && setSrc(next));
    return () => {
      live = false;
    };
  }, [emoji, name]);

  async function run(work: () => Promise<string | null>) {
    setBusy(true);
    onProblem(null);
    const failure = await work();
    setBusy(false);
    if (failure !== null) onProblem(failure);
    else setRenaming(null);
  }

  return (
    <>
      <SettingsRow
        title={`:${name}:`}
        picture={src === null ? <View style={styles.picture} /> : <Image source={{ uri: src }} style={styles.picture} resizeMode="contain" />}
        control={
          !emoji.canEdit || renaming !== null ? null : (
            <RowButton label="Change" accessibilityLabel={`Change ${name}`} disabled={busy} onPress={() => setRenaming(name)} testID={`emoji-change-${name}`} />
          )
        }
      />
      {renaming === null ? null : (
        <RowDetail>
          <TextField
            label="Name"
            value={renaming}
            onChangeText={(next) => setRenaming(next.toLowerCase())}
            accessibilityLabel={`New name for ${name}`}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
          />
          {/* Said here, where Remove is: no note is edited by it. */}
          <RowNote>If you remove it, notes that use it show its name as text.</RowNote>
          <RowButtons stack>
            <RowButton label="Save" disabled={busy || renaming === name || !CUSTOM_EMOJI_NAME.test(renaming)} onPress={() => void run(() => emoji.rename(name, renaming))} />
            <RowButton label="Cancel" disabled={busy} onPress={() => setRenaming(null)} />
            <RowButton tone="danger" label="Remove" accessibilityLabel={`Remove ${name}`} disabled={busy} onPress={() => void run(() => emoji.remove(name))} />
          </RowButtons>
        </RowDetail>
      )}
    </>
  );
}

const styles = StyleSheet.create({ picture: { width: 26, height: 26 } });
