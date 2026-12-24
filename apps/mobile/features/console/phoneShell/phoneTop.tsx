import { useRef, useState, type RefObject } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "../../design/components/Text";
import { layout, motion, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { baseName, displayName } from "../files/paths";
import { useNameGone } from "./noteLine";
import type { HomeView } from "../home/homeView";
import { goToLevel, pageTarget } from "../home/phoneBack";
import type { ConsoleData } from "../types";
import { CapsuleKey, PhoneCapsule, PhoneKey } from "./PhoneKeys";
import { useOpenComments } from "./PhoneTools";
import { usePhoneShell } from "./PhoneShellContext";

/** The phone shell's top left: the files over Notes, and Back everywhere else. */
export function PhoneTopLead({ data, list, previous }: { data: ConsoleData; list: boolean; /** The page before this one, as `usePreviousPage` keeps it. */ previous: string | null }) {
  const shell = usePhoneShell();
  if (list) return <PhoneKey icon="panelLeft" label="Files" onPress={() => shell?.openFiles()} testID="phone-files-key" />;
  // The page before this one, wherever it was; a note opened by its link has none, and goes to Notes.
  const back = () => goToLevel(previous === null ? { folder: null, label: "Notes", view: "inbox" satisfies HomeView } : pageTarget(previous), data.files);
  return (
    <View>
      <NameInBar name={data.files.selectedPath === null ? "" : displayName(baseName(data.files.selectedPath))} />
      <PhoneKey icon="chevronLeft" label="Back" onPress={back} testID="phone-back" />
    </View>
  );
}

/** The open note's name between the keys, once its own has scrolled under them. */
function NameInBar({ name }: { name: string }) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const gone = useNameGone();
  // Where the Back key is on the screen, so the band can start at the screen's own corner from inside it.
  const corner = useRef<View | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const measure = () => corner.current?.measureInWindow((x, y) => setAt((was) => (was.x === x && was.y === y ? was : { x, y })));
  // The page's own colour behind the keys, fading out under them, so the note's lines do not run through the name.
  return (
    <View ref={corner} onLayout={measure} style={styles.corner} pointerEvents="none">
      <View aria-hidden style={[styles.band, { left: -at.x, top: -at.y, width, paddingTop: at.y }, gone && name !== "" && styles.shown]} testID="phone-name-in-bar">
        <Text numberOfLines={1} style={styles.name}>
          {name}
        </Text>
      </View>
    </View>
  );
}

/** In a browser the band's foot fades into the note and it comes and goes softly; elsewhere it is a plain band. */
const FADES = {
  maskImage: "linear-gradient(black 70%, transparent)",
  WebkitMaskImage: "linear-gradient(black 70%, transparent)",
  transitionProperty: "opacity",
  transitionDuration: `${motion.layoutMs}ms`,
} as object;

/** The capsule of two keys, the page's edge and a little air (pt). */
const ENDS = layout.minTouchTarget * 2 + space.x2 + space.x4 + space.x2;

/** The top right over Notes and a folder: search. */
export function PhoneTopSearch({ onSearch }: { onSearch: () => void }) {
  return <PhoneKey icon="search" label="Search" onPress={onSearch} testID="phone-search" />;
}

/** The top right over an open note: its tools, with how many comments wait there, and everything else it can do. */
export function PhoneNoteKeys({ data, onActions, actionsRef }: { data: ConsoleData; onActions: (() => void) | undefined; actionsRef: RefObject<View | null> }) {
  const shell = usePhoneShell();
  const comments = useOpenComments(data);
  return (
    <PhoneCapsule>
      <CapsuleKey icon="panelRight" label="Tex and comments" count={comments} onPress={() => shell?.openTools()} testID="phone-tools-key" />
      {onActions === undefined ? null : (
        <View ref={actionsRef} collapsable={false}>
          <CapsuleKey icon="more" label="Note actions" onPress={onActions} testID="note-actions" />
        </View>
      )}
    </PhoneCapsule>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    corner: { position: "absolute", left: 0, top: 0, width: 0, height: 0 },
    // Both ends clear of the wider one, the capsule, so the name is in the middle of the screen.
    band: { position: "absolute", paddingHorizontal: ENDS, paddingBottom: space.x5, backgroundColor: colors.noteSheet, opacity: 0, ...FADES },
    shown: { opacity: 1 },
    name: { height: layout.minTouchTarget, lineHeight: layout.minTouchTarget, textAlign: "center", fontSize: touchType.ui, fontWeight: "600", color: colors.text },
  });
