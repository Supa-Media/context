import { useEffect, useRef, useState, type RefObject } from "react";
import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "../../design/components/Text";
import { layout, motion, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { offerFindPlace } from "../files/editorReach";
import { baseName, displayName } from "../files/paths";
import { useNameGone } from "./noteLine";
import { usePillUp } from "../../meetings/components/pillRoom";
import type { HomeView } from "../home/homeView";
import { goToLevel, HOME_LABEL, pageTarget } from "../home/phoneBack";
import type { ConsoleData } from "../types";
import { CapsuleKey, PhoneCapsule, PhoneKey } from "./PhoneKeys";
import { HeadFadeFromKey } from "./PageFades";
import { useOpenComments } from "./useOpenComments";
import { usePhoneShell } from "./PhoneShellContext";

/** The console's bar begins 12 in; the phone's own edge is 16. */
const EDGE = { marginLeft: space.x4 - space.x3 };

/** The phone shell's top left: the files over Home, and Back everywhere else. */
export function PhoneTopLead({ data, list, previous }: { data: ConsoleData; list: boolean; /** The page before this one, as `usePreviousPage` keeps it. */ previous: string | null }) {
  const shell = usePhoneShell();
  if (list && shell?.selecting === true) return <View style={EDGE}><HeadFadeFromKey /><PhoneKey icon="close" label="Stop selecting" onPress={() => shell.setSelecting(false)} testID="phone-select-done" /></View>;
  if (list) return <View style={EDGE}><HeadFadeFromKey /><PhoneKey icon="panelLeft" label="Files" onPress={() => shell?.openFiles()} testID="phone-files-key" /></View>;
  // The page before this one, wherever it was; a note opened by its link has none, and goes Home.
  const back = () => goToLevel(previous === null ? { folder: null, label: HOME_LABEL, view: "inbox" satisfies HomeView } : pageTarget(previous), data.files);
  return (
    <View style={EDGE}>
      <NameInBar name={data.files.selectedPath === null ? "" : displayName(baseName(data.files.selectedPath))} />
      <PhoneKey icon="chevronLeft" label="Back" onPress={back} testID="phone-back" />
    </View>
  );
}

/** The open note's name between the keys, once its own has scrolled under them. */
function NameInBar({ name }: { name: string }) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  // The recording pill takes this place while something is recording.
  const pill = usePillUp();
  const gone = useNameGone() && !pill;
  // Where the Back key is on the screen, so the band can start at the screen's own corner from inside it.
  const corner = useRef<View | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  // Find in note is drawn here, below the keys and outside the note, so it stays while the note scrolls (`editorReach.ts`).
  const find = useRef<View | null>(null);
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "web" || find.current === null) return undefined;
    const place = find.current as unknown as HTMLElement;
    const withdraw = offerFindPlace(place);
    // The band stands behind the bar while it is up, so the note passes under both and not between them.
    const watch = new MutationObserver(() => setFinding(place.querySelector("[role=search]") !== null));
    watch.observe(place, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      withdraw();
    };
  }, []);
  const measure = () => corner.current?.measureInWindow((x, y) => setAt((was) => (was.x === x && was.y === y ? was : { x, y })));
  // The page's own colour behind the keys, fading out under them, so the note's lines do not run through the name.
  return (
    <View ref={corner} onLayout={measure} style={styles.corner} pointerEvents="none">
      <View aria-hidden style={[styles.band, { left: -at.x, top: -at.y, width, paddingTop: at.y }, finding && styles.behindFind, (finding || (gone && name !== "")) && styles.shown]} testID="phone-name-in-bar">
        <Text numberOfLines={1} style={[styles.name, !gone && styles.unsaid]}>
          {name}
        </Text>
      </View>
      <View ref={find} style={[styles.find, { left: space.x3 - at.x, width: width - space.x3 * 2 }]} pointerEvents="auto" testID="phone-find-place" />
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

/** The find bar's height and the air under it (pt), as `findInNote.ts` draws it. */
const FIND_BAR = 52;
/** A taller band fades over the same last stretch, not over the same share of itself. */
const FOOT_FADE = {
  maskImage: "linear-gradient(black calc(100% - 20px), transparent)",
  WebkitMaskImage: "linear-gradient(black calc(100% - 20px), transparent)",
} as object;

/** The capsule of two keys, the page's edge and a little air (pt). */
const ENDS = layout.minTouchTarget * 2 + space.x1 + space.x4 + space.x2;

/** The top right over a folder: search. Over Home there is more (`PhoneNotesKeys.tsx`). */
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
          <CapsuleKey after icon="more" label="Note actions" onPress={onActions} testID="note-actions" />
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
    // The find bar's height more, and the fade kept to the foot.
    behindFind: { paddingBottom: space.x5 + FIND_BAR, ...FOOT_FADE },
    // The note's own title is still on the page: the bar does not say it twice.
    unsaid: { opacity: 0 },
    // Under the keys: the rest of the bar's height below them.
    find: { position: "absolute", top: layout.minTouchTarget + (layout.phoneTopBar - layout.minTouchTarget) / 2 },
    name: { height: layout.minTouchTarget, lineHeight: layout.minTouchTarget, textAlign: "center", fontSize: touchType.ui, fontWeight: "600", color: colors.text },
  });
