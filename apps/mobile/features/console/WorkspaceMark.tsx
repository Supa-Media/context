import { Image, StyleSheet, View } from "react-native";

import type { DotTone } from "../design/components/Dot";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";
import { pointerType as t } from "../design/tokens";
import type { MarkIcon } from "./useWorkspaceIcons";

/**
 * The workspace's mark: an 18pt square carrying a photo, an emoji or one letter.
 *
 * Flat, as the approved mock draws it (guide section 2: no rings or dots on
 * avatars, no tinted boxes). It is a hairline frame around whatever the owner
 * chose, on the paper ground, with no fill and no shadow.
 *
 * ## `tone` is not drawn
 *
 * It was the mark's fill and, under a photo, a ring round it: the storage
 * status of the workspace, shown as colour on the picture. That is a status
 * dot by another name, and the guide rules it out. Status is plain words with
 * a pencil mark (section 2), and the workspace's own status is the strip's
 * job to say, not the picture's. The prop stays in the type so the callers
 * that pass it still compile; nothing here reads it.
 *
 * ## Why it is its own module
 *
 * It was private to `SwitcherMenu` and the phone wants the same object: the
 * phone's context strip opens with the same mark at the head of the path. Two
 * copies of an 18pt square with one letter in it are two places for the letter
 * rule to drift, and the rule is not obvious (see `letter` below).
 *
 * Not `AccountBlock`'s `Avatar`, which is a 26pt circle: this is smaller, it is
 * square-with-a-radius rather than round, and the two are different objects, a
 * person and a workspace.
 *
 * ## The letter is the fallback, not the drawing
 *
 * An owner can choose a photo or an emoji instead, and this draws whichever of
 * the three it is handed. The letter is the default that stands in when there
 * is nothing chosen.
 *
 * **It still never fetches.** A photo arrives already resolved to a `uri` by
 * `useWorkspaceIcons`, which is where the action call and the cache live. This
 * component is mounted several times on one screen for the same workspace, and
 * a fetch in here would be one request per mount of a picture that cannot have
 * changed.
 */
export function WorkspaceMark({
  label,
  icon,
  size,
}: {
  label: string;
  /**
   * Not drawn (see the file comment). Kept in the type for the callers that
   * still pass the storage status, so they keep compiling.
   */
  tone?: DotTone;
  /** The owner's choice, resolved. Absent — and a photo still loading — is the letter. */
  icon?: MarkIcon;
  /**
   * Drawn larger than the list's 18pt — the phone's top-left account button,
   * where the workspace's mark stands in for the person's avatar (owner,
   * 2026-10-01). The same square, scaled: corner, letter and photo inset.
   */
  size?: number;
}) {
  const styles = useThemedStyles(makeStyles);
  const scaled =
    size === undefined
      ? null
      : {
          mark: { width: size, height: size, borderRadius: Math.round(size * 0.28) },
          letter: { fontSize: Math.round(size * 0.5) },
          emoji: { fontSize: Math.round(size * 0.62), lineHeight: size - 1 },
          photo: { width: size - 2, height: size - 2, borderRadius: Math.round(size * 0.24) },
        };
  /*
    The first letter that is one, so `@seyi` marks S rather than `@`. A label
    with no letters at all — a slug of digits — falls back to the first
    character rather than drawing an empty square.
  */
  const letter = (/\p{L}/u.exec(label)?.[0] ?? label.slice(0, 1)).toUpperCase();
  /*
    A photo fills the frame. `resizeMode="cover"` rather than `contain`: these
    are square and photos are not, and a letterboxed avatar in a rail reads as
    a broken image.

    React Native's own `Image` rather than `expo-image`. The source is a `data:`
    URI that `useWorkspaceIcons` has already cached for the session, so the
    caching and the transitions that would justify the heavier component have
    nothing left to do here.
  */
  if (icon?.kind === "photo") {
    return (
      <View style={[styles.mark, scaled?.mark]} aria-hidden>
        <Image source={{ uri: icon.uri }} style={[styles.markPhoto, scaled?.photo]} resizeMode="cover" />
      </View>
    );
  }
  return (
    <View style={[styles.mark, scaled?.mark]} aria-hidden>
      {icon?.kind === "emoji" ? (
        /*
          `markEmoji` drops the weight and the colour the letter needs. A colour
          emoji ignores `color`, but a monochrome one (✏️, ⚖️, ⭐ without its
          variation selector on some platforms) does not, and would otherwise
          come out in `ink`.
        */
        <Text style={[styles.markEmoji, scaled?.emoji]}>{icon.emoji}</Text>
      ) : (
        <Text style={[styles.markLetter, scaled?.letter]}>{letter}</Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /*
      A hairline frame on the paper ground, no fill. The frame is the only
      edge the mark has; it is drawn in `lineStrong` so it reads on both
      palettes without a shadow.
    */
    mark: {
      width: 18,
      height: 18,
      borderRadius: 5,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
    },
    /** `ink` is the text colour on the paper ground in either scheme. */
    markLetter: { fontSize: t.label, fontWeight: "600", color: colors.ink },
    /*
      No `color` and no weight: an emoji is its own artwork. `ui` rather than
      the letter's `label`, because a glyph with no ascender to spare reads
      smaller than a capital at the same size, and a role from the scale
      rather than `label + 2`, which is a literal wearing a token's clothes.
    */
    markEmoji: { fontSize: t.ui, lineHeight: 17 },
    /** Fills the frame inside its hairline. */
    markPhoto: { width: 16, height: 16, borderRadius: 4 },
  });
