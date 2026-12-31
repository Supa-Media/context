import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useAction, useMutation } from "convex/react";

import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { WORKSPACE_ICON_EMOJI } from "@context/shared";
import { pickSquarePhoto } from "./pickSquarePhotoEntry";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { Text } from "../../../design/components/Text";
import { pointerType as t, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { RowButton, RowButtons, useCompactSettings } from "../rows/SettingsRow";
import type { MarkIcon } from "../../useWorkspaceIcons";

/** Saving what a workspace draws: one emoji, a photo, or neither. `onSaved` runs only when it saved. */
export function useWorkspaceIconSave(workspaceId: string | null, onSaved: () => void) {
  const setIcon = useMutation(api.functions.workspaces.setWorkspaceIcon);
  const setPhoto = useAction(api.functions.files.setWorkspaceIconPhoto);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(run: (id: Id<"workspaces">) => Promise<unknown>) {
    if (workspaceId === null) return;
    setBusy(true);
    setError(null);
    try {
      await run(workspaceId as Id<"workspaces">);
      onSaved();
    } catch (failure) {
      /*
        The server's own sentence where there is one — "A workspace icon must be
        at most 1048576 bytes", "A workspace icon is a single emoji" — for the
        reason the editor's image paste gives: somebody wrote those words for
        exactly this moment and this control has nothing better to say.
      */
      const message = (failure as { data?: { message?: string } })?.data?.message;
      setError(message ?? "That didn’t save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function pickPhoto() {
    const picked = await pickSquarePhoto();
    if (picked.kind === "canceled") return;
    if (picked.kind === "error") {
      setError(picked.message);
      return;
    }
    await choose((id) => setPhoto({ workspaceId: id, bytes: picked.bytes, contentType: picked.contentType }));
  }

  return {
    busy,
    error,
    pickPhoto: () => void pickPhoto(),
    /** `null` goes back to the drawn mark. */
    setEmoji: (emoji: string | null) => void choose((id) => setIcon({ workspaceId: id, emoji })),
  };
}

/** The emoji a workspace can be drawn with: nine across, six on a phone, the pick swiped with the highlighter. */
export function WorkspaceEmojiGrid({ chosen, disabled, onChoose }: { chosen: string | null; disabled: boolean; onChoose: (emoji: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const compact = useCompactSettings();
  return (
    <View style={styles.grid}>
      {WORKSPACE_ICON_EMOJI.map((emoji) => {
        const on = emoji === chosen;
        return (
          <Pressable
            key={emoji}
            role="button"
            accessibilityLabel={`Use ${emoji} as this workspace’s icon`}
            accessibilityState={{ selected: on, disabled }}
            aria-pressed={on}
            disabled={disabled}
            onPress={() => onChoose(emoji)}
            style={[styles.cell, compact ? styles.cellTouch : null]}
            testID={`workspace-icon-emoji-${emoji}`}
          >
            <SketchBox look={on ? "pick" : null} color={colors.pickWash} seed={`emoji:${emoji}`} style={styles.cellPick}>
              <Text style={styles.cellGlyph}>{emoji}</Text>
            </SketchBox>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Choosing what a workspace draws in its mark.
 *
 * ## Why this control exists
 *
 * The mark derived one letter from the slug, and a person holding `@seyi` and
 * `@supa` got **S** twice — same square, same colour, side by side in the
 * switcher, which is the control whose entire job is telling contexts apart.
 *
 * ## Why it is collapsed until asked for
 *
 * It sits under the identity block and opens on a press of the picture, which
 * is the thing it changes. Left open it would be a 48-cell grid at the top of
 * the first screen of settings — above Storage and Sharing, which are what
 * people actually come here for — and an icon is chosen roughly once per
 * workspace, ever.
 *
 * ## Owner-only, and the control is simply absent otherwise
 *
 * The section's own rule ("absent rather than disabled — a greyed row inviting
 * somebody to press it is a worse answer than no row"), and here it is also the
 * honest one: the icon is drawn in the rail of every member, so it goes with
 * the workspace's name and its storage rather than with the notes an editor may
 * write. A non-owner sees the mark and no way in, which is what they can do.
 */
export function WorkspaceIconPicker({
  workspaceId,
  icon,
  onClose,
  allowPhoto = true,
}: {
  workspaceId: string;
  /** What the mark draws now, so the current choice can be marked as chosen. */
  icon?: MarkIcon;
  onClose: () => void;
  /**
   * Whether "Choose a photo…" is offered. A photo is written into the
   * workspace's bucket, so the new-workspace flow turns it off on a run with no
   * verified bucket rather than offering a button whose only outcome is an
   * error. Settings always has one to offer.
   */
  allowPhoto?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const save = useWorkspaceIconSave(workspaceId, onClose);

  return (
    <View style={styles.card} testID="workspace-icon-picker">
      <WorkspaceEmojiGrid chosen={icon?.kind === "emoji" ? icon.emoji : null} disabled={save.busy} onChoose={save.setEmoji} />

      <RowButtons>
        {allowPhoto ? (
          <RowButton
            label="Choose a photo"
            onPress={save.pickPhoto}
            disabled={save.busy}
            testID="workspace-icon-photo"
          />
        ) : null}
        {/*
          Only where there is something to undo. "Use the letter" on a workspace
          already drawing its letter is a control whose only outcome is nothing
          happening — the same rule the settings catalogue applies to rows.
        */}
        {icon === undefined ? null : (
          <RowButton
            label="Use the letter"
            onPress={() => save.setEmoji(null)}
            disabled={save.busy}
            testID="workspace-icon-clear"
          />
        )}
      </RowButtons>

      {save.error === null ? null : (
        <Text variant="rowSub" style={styles.error} testID="workspace-icon-error">
          {save.error}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: { gap: space.x3 },
    /*
      Wraps, and deliberately does not scroll. A vertical scroller inside the
      settings panel's own vertical scroller is two responders fighting for one
      drag — see `WORKSPACE_ICON_EMOJI` for why the list was shortened to suit
      the layout rather than the layout bent to fit the list.
    */
    grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 2 },
    cell: { width: `${100 / 9}%`, height: 44, alignItems: "center", justifyContent: "center" },
    cellTouch: { width: `${100 / 6}%`, height: 48 },
    cellPick: { alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
    /*
      `title`, from the scale, rather than a number that looked right in a 44pt
      cell — `typeScale.test.ts` fails on a literal `fontSize` anywhere under
      `features/`, and the cell was sized to the scale rather than the reverse.
    */
    cellGlyph: { fontSize: t.title, lineHeight: 36 },
    error: { color: colors.crit },
  });
