import { StyleSheet, View } from "react-native";
import { EmptyState } from "../../../design/components/EmptyState";
import { awayWords, type MacHost } from "../../storage/macHost";

/**
 * Nothing open: a note's drawing and three words in the middle of the pane, and
 * nothing else (guide section 7; Sayo, 2026-12-14, removed the line under it).
 */
export function Empty() {
  return (
    <View style={styles.middle} testID="browse-empty">
      <EmptyState icon="file" headline="Choose a note" />
    </View>
  );
}

export interface NoStorageFacts {
  owner: boolean;
  /** It lives on a Mac this window can't read it from. */
  local?: boolean;
  /** What is known of that Mac. */
  host?: MacHost;
  /** This window is a Mac app from before it could open these notes. */
  macApp?: boolean;
  onConnect?: () => void;
}

/** A workspace whose notes can't be drawn here: it has nowhere to keep them yet, or they are on a Mac. The page says which, with the one way on. */
export function NoStorage({ owner, local, host, macApp = false, onConnect }: NoStorageFacts) {
  if (local === true) {
    const asleep = host?.state === "asleep";
    // An older Mac app has to be updated before asking again could find anything.
    const askable = asleep || host?.state === "unreachable" || (host?.state === "absent" && !macApp);
    const checking = host?.state === "checking";
    return (
      <View style={styles.middle} testID="browse-on-a-mac">
        <EmptyState
          icon={asleep ? "moon" : "laptop"}
          {...awayWords({ owner, host, macApp, now: Date.now() })}
          {...(askable && host.retry !== undefined
            ? { action: { label: "Check again", onPress: host.retry, testID: "browse-check-mac" } }
            : checking || !owner || onConnect === undefined
              ? {}
              : { action: { label: "Open hosting settings", onPress: onConnect, testID: "browse-connect-storage" } })}
        />
      </View>
    );
  }
  return (
    <View style={styles.middle} testID="browse-no-storage">
      <EmptyState
        icon="folder"
        headline={owner ? "Where should this workspace live?" : "Waiting for the owner to choose hosting"}
        {...(!owner || onConnect === undefined ? {} : { action: { label: "Choose hosting", onPress: onConnect, testID: "browse-connect-storage" } })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  middle: { flexGrow: 1, justifyContent: "center" },
});
