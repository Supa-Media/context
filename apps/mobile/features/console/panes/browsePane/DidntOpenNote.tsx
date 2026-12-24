import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { StyleSheet, View } from "react-native";
import { EmptyState } from "../../../design/components/EmptyState";
import { Loading } from "../../../design/components/Loading";
import type { FileBrowser } from "../../files/browser";
import { baseName, displayName } from "../../files/paths";

export const DIDNT_OPEN_DETAIL = "Your note is safe. It took too long to load.";

/** The longest name the title carries whole: with "didn't open" after it, two lines on a phone. */
const NAME_LIMIT = 40;

/** The note's name, cut with an ellipsis when it is long, so the title always gets to what happened. */
export function shortName(path: string): string {
  const name = displayName(baseName(path));
  // The isolates come off before the cut, which could leave one open, and go back on after it.
  const letters = Array.from(name.replace(/[\u2068\u2069]/g, ""));
  return letters.length <= NAME_LIMIT ? name : isolateForDisplay(`${letters.slice(0, NAME_LIMIT - 1).join("").trimEnd()}…`);
}

/** The note this page is drawn for, or null: the selected one, when no try at it was answered and nothing is in the editor. */
export function didntOpenOnScreen(files: Pick<FileBrowser, "didntOpen" | "selectedPath" | "editor">): string | null {
  const path = files.didntOpen ?? null;
  return path !== null && path === files.selectedPath && files.editor.path !== path ? path : null;
}

/**
 * A note the server was too busy to read at every try, in the middle of the
 * pane where it would be: which note, that it is safe, and Try again. Pressing
 * it puts the loading mark in the same place, and the note or this page
 * follows. Until 2026-12-24 this was an empty editor under a yellow line that
 * promised to catch up and never did.
 */
export function DidntOpenNote({ path, trying, onRetry }: { path: string; trying: boolean; onRetry: () => void }) {
  return (
    <View style={styles.middle} role={trying ? undefined : "alert"} testID="note-didnt-open">
      {trying ? (
        <Loading place="pane" words="Opening" testID="note-didnt-open-trying" />
      ) : (
        <EmptyState
          icon="file"
          headline={`${shortName(path)} didn’t open`}
          detail={DIDNT_OPEN_DETAIL}
          action={{ label: "Try again", onPress: onRetry, testID: "note-didnt-open-retry" }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ middle: { flexGrow: 1, justifyContent: "center" } });
