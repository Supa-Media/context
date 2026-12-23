import { Tex } from "../../chaos/Tex";
import { useTexWriting } from "../files/comments/tex/texWriting";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { PressRow } from "../../design/components/Button";
import { Menu } from "../../design/components/Menu";
import type { Anchor } from "../../design/components/popoverPlacement";
import { Text } from "../../design/components/Text";
import { radii } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import type { MenuItem } from "../files/menuItem";
import { FaceView } from "../faces/PersonFace";
import { useFace } from "../faces/useFace";
import { BotAvatar, useBotIdentity } from "../faces/BotAvatar";
import { agentShown } from "../faces/botIdentity";
import { UnboundFace } from "../faces/AgentIdentityFace";
import {
  memberName,
  memberWhere,
  pileFaces,
  pileGeometry,
  presenceLabel,
  presenceListTitle,
  presenceShown,
} from "./pile";
import type { Presence } from "./presenceContract";
import type { PresenceMember } from "./protocol";

/**
 * Who else is in this note: a small stack of faces at the end of the note's
 * breadcrumb row, with the names one press away.
 *
 * It sits on a row that is always drawn — the pointer layout's note head and
 * the phone's path band — so somebody arriving adds nothing to the layout and
 * the note never moves. It used to be a row of its own above the title, with a
 * pill naming the same people the avatars showed and then counting them.
 *
 * Pressing it opens the shared `Menu`: a popover on a pointer layout and a
 * sheet on a phone, each row a person, and where they are in the note.
 *
 * **It renders nothing when nobody else is here**, which is almost always, and
 * nothing when presence is unavailable. The faces are the colour the room gave
 * each person, the colour their caret is drawn in, under their face. People
 * are circles showing their face (`PersonFace`); agents are rounded squares
 * showing their bot's own logo, else their person's face (Seyi, 2026-12-03).
 * A person is never initials (Dev2, 2026-09-28); a bot with no logo is its
 * initial, because it still has a name.
 *
 * On the homepage a cast member can "click" a face (`presence.peek`): the list
 * opens as a press would open it, and closes itself after a moment.
 */
export function PresencePile({
  presence,
  compact,
  texWriting: texWritingProp,
  you = null,
}: {
  presence: Presence;
  compact: boolean;
  /** Tex is writing in this note now: its `#` face is drawn in the pile, even with nobody else here. */
  texWriting?: boolean;
  /** This person's name: their own face shows last before Tex, even when nobody else is here. */
  you?: string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const triggerRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | undefined>(undefined);
  const openList = () => {
    triggerRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
    });
    setOpen(true);
  };
  const texWritingHere = useTexWritingIn(presence);
  const texWriting = texWritingProp ?? texWritingHere;
  const peek = presence.peek?.step ?? 0;
  useEffect(() => {
    if (peek === 0) return;
    openList();
    const timer = setTimeout(() => setOpen(false), PEEK_MS);
    return () => clearTimeout(timer);
  }, [peek]);
  const shown = presenceShown(presence);
  if (!shown && !texWriting && you === null) return null;
  // With nobody else here the pile is Tex alone, and it is not a list to open.
  const people = shown ? presence.members : [];

  const reconnecting = presence.phase === "reconnecting";
  const geometry = pileGeometry(compact);
  const { faces, more } = pileFaces(people, geometry.limit);
  // Size and overlap as styles, so a phone's smaller pile is one object.
  const sized = sizeStyle(geometry);
  const items: MenuItem<string>[] = people.map((member) => ({
    id: member.id,
    // An agent is named as its bot, or "@seyi (unbound)": never as the person whose grant it is on.
    label: memberName(member),
    // Read when the list opens, not on every caret move: the pile itself
    // shows no positions, so there is nothing to keep fresh while it is shut.
    detail: memberWhere(member, presence.shared),
    leading: <Face member={member} ring={false} />,
    testID: `presence-person-${member.id}`,
  }));

  return (
    <>
      <View ref={triggerRef}>
        <PressRow
          accessibilityLabel={shown ? presenceLabel(presence) : texWriting ? "Tex is writing" : "Only you are here"}
          ariaHasPopup="menu"
          ariaExpanded={open}
          radius={radii.pill}
          style={styles.pile}
          hoverStyle={styles.hover}
          disabled={reconnecting || people.length === 0}
          // On the control itself, so a check can read its accessible name.
          testID="presence-pile"
          onPress={openList}
        >
          <View style={[styles.faces, reconnecting && styles.dim]}>
            {faces.map((member, index) => (
              <Face key={member.id} member={member} stacked={index > 0} sized={sized} />
            ))}
            {more > 0 ? (
              <View
                style={[styles.face, sized.face, styles.ring, styles.more, sized.stacked]}
                testID="presence-more"
              >
                <Text variant="treeMeta" style={[styles.moreText, sized.text]}>{`+${more}`}</Text>
              </View>
            ) : null}
            {you !== null ? <YouFace name={you} stacked={faces.length > 0 || more > 0} sized={sized} /> : null}
            {texWriting ? <TexFace stacked={people.length > 0 || you !== null} sized={sized} /> : null}
          </View>
          {reconnecting ? (
            <Text variant="meta" style={styles.note}>
              Reconnecting
            </Text>
          ) : null}
        </PressRow>
      </View>
      {open ? (
        <Menu<string>
          items={items}
          title={presenceListTitle(presence)}
          // The homepage's cast is a demonstration. The sheet says so under
          // its heading; the pile's own label says so to a screen reader.
          titleDetail={presence.demo === true ? "A demo, played on this page" : undefined}
          anchor={anchor}
          onSelect={() => undefined}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** Tex writing in this note: for this person (their editor says so) or for somebody else here (the room does). */
export function useTexWritingIn(presence: Presence | undefined): boolean {
  const here = useTexWriting();
  return here || presence?.members.some((member) => member.tex) === true;
}

/** How long a cast member's click keeps the list open. */
const PEEK_MS = 2_600;

function Face({
  member,
  stacked = false,
  ring = true,
  sized,
}: {
  member: PresenceMember;
  stacked?: boolean;
  /** The pile's size for this density; the list's own faces take the default. */
  sized?: ReturnType<typeof sizeStyle>;
  /** Off in the list, where the face sits on the menu's surface, not the note. */
  ring?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  // An agent is its bot, by the bot's own logo (or initial), else the person its connection is for, by their own face:
  // never the app it runs in, nor a robot (Seyi, 2026-12-03, replacing Dev2's robot of 2026-09-28).
  useBotIdentity(null);
  const shown = member.isAgent ? agentShown(member.name) : null;
  const bot = shown?.kind === "bot" ? shown.bot : undefined;
  const face = useFace(shown === null ? member.name : shown.kind === "unbound" ? shown.person : null);
  const size = sized?.face.width ?? FACE;
  return (
    <View
      aria-hidden
      testID="presence-face"
      style={[
        styles.face,
        sized?.face,
        ring ? styles.ring : null,
        // `null` when a peer sent no usable colour; the muted token reads as
        // present and unremarkable rather than as a ninth hue.
        member.color === null ? styles.noColor : { backgroundColor: member.color },
        member.isAgent ? [styles.agent, sized?.agent] : null,
        // A bot's character sits on the paper, never on its caret's colour, where its own ink could be lost.
        bot?.src === null ? styles.character : null,
        stacked ? (sized?.stacked ?? styles.stacked) : null,
      ]}
    >
      {bot !== undefined ? (
        <BotAvatar bot={bot} size={size} />
      ) : shown?.kind === "unbound" ? (
        // An agent no bot says it is: its person's face, faded in the dashed ring, never as the person (Seyi, 2026-12-05).
        <UnboundFace person={shown.person} size={size} />
      ) : (
        <FaceView face={face} name={member.name} size={size} testID="presence-face-inner" />
      )}
    </View>
  );
}

/** The viewer's own face, after everybody else's. */
function YouFace({ name, stacked, sized }: { name: string; stacked: boolean; sized?: ReturnType<typeof sizeStyle> }) {
  const styles = useThemedStyles(makeStyles);
  const face = useFace(name);
  const size = sized?.face.width ?? FACE;
  return (
    <View aria-hidden testID="presence-you" style={[styles.face, sized?.face, styles.ring, styles.noColor, stacked ? (sized?.stacked ?? styles.stacked) : null]}>
      <FaceView face={face} name={name} size={size} testID="presence-you-inner" />
    </View>
  );
}

/**
 * Tex's own face while a run is writing in the note: the blue googly-eyed #
 * the chat header draws (`chaos/Tex`), the one Tex logo. Not a person; no list.
 */
function TexFace({ stacked, sized }: { stacked: boolean; sized?: ReturnType<typeof sizeStyle> }) {
  const styles = useThemedStyles(makeStyles);
  const size = sized?.face.width ?? FACE;
  return (
    <View
      accessibilityLabel="Tex is writing"
      testID="presence-tex"
      style={[styles.face, sized?.face, styles.ring, styles.tex, stacked ? (sized?.stacked ?? styles.stacked) : null]}
    >
      <Tex chaos={0} size={size - 4} />
    </View>
  );
}

const FACE = pileGeometry(false).face;

/**
 * The per-density half of a face's style: its size, its overlap, and what the
 * face can hold.
 *
 * The member's full name is in the list the pile opens, which is where it is
 * read; the face itself carries no text.
 */
function sizeStyle({ face, overlap }: { face: number; overlap: number }) {
  const small = face < FACE;
  return {
    face: { width: face, height: face, borderRadius: face / 2 },
    agent: { borderRadius: Math.round((face * 7) / 24) },
    stacked: { marginLeft: -overlap },
    // For the "+2" face, the one face still drawn in text.
    text: small ? { lineHeight: face - 4 } : null,
  };
}

const makeStyles = (c: Colors) =>
  StyleSheet.create({
    pile: { flexDirection: "row", alignItems: "center", gap: 6, padding: 2 },
    hover: { backgroundColor: c.surface2 },
    faces: { flexDirection: "row", alignItems: "center" },
    dim: { opacity: 0.45 },
    face: {
      width: FACE,
      height: FACE,
      borderRadius: FACE / 2,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    // The ring is the note's own paper, so an overlap reads as a stack of
    // faces in both themes rather than faces sitting in grey boxes — which is
    // what the chrome's colour drew on a note.
    ring: { borderWidth: 2, borderColor: c.noteSheet },
    agent: { borderRadius: radii.sm },
    character: { backgroundColor: c.noteSheet },
    stacked: { marginLeft: -3 },
    noColor: { backgroundColor: c.chromeMuted },
    more: { backgroundColor: c.surface3 },
    moreText: { color: c.muted, fontWeight: "700" },
    tex: { backgroundColor: c.surface, alignItems: "center", justifyContent: "center" },
    note: { color: c.muted },
  });
