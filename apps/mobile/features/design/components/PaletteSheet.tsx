import { CloseButton } from "./CloseButton";
import type { ReactNode, RefObject } from "react";
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { layout, radii, space, touchType } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { FocusReturn } from "./FocusReturn";
import { Icon } from "./Icon";
import { PageTitle } from "./PageTitle";
import { PressRow } from "./PressRow";
import { Text } from "./Text";

/**
 * What a phone's search adds above the notes it finds: the "Look in" chips and
 * the folders and tags that match (boards 03 and 04). The palette keeps which
 * chip is on (`look`, "all" for none) so it resets each time search opens;
 * the caller draws the rest from it. `notes: false` hides the note rows.
 */
export interface PaletteLookIn {
  render(state: { query: string; found: number; look: string; setLook: (look: string) => void }): {
    chips: ReactNode;
    places: ReactNode;
    notes: boolean;
  };
}

/**
 * Search on a phone (boards 03 and 04 of the phone Home artboards, approved by
 * the owner on 2026-09-30): a big "Search" title, the results under it, and
 * the field at the bottom where the bottom bar's field was, so it rides up on
 * the keyboard under a thumb. The bar's quick-note button becomes an X that
 * closes search, in the same place.
 *
 * It was a sheet with the field at the top and a Cancel word beside it, which
 * put the field a thumb's reach away from the bar that opened it.
 */
export function PaletteSheet({
  field,
  onDismiss,
  top = false,
  wentSomewhere,
  children,
}: {
  field: ReactNode;
  onDismiss: () => void;
  /** The field over the results with Cancel beside it, and no title: the phone's tabs, whose bar has no field. */
  top?: boolean;
  /** See `FocusReturn`. */
  wentSomewhere?: RefObject<boolean>;
  /** Scope chips, headings, notices and the list, top to bottom. */
  children: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal aria-label="Search" transparent animationType="slide" visible onRequestClose={onDismiss}>
      <FocusReturn wentSomewhere={wentSomewhere} />
      <KeyboardAvoidingView
        /*
          The field is at the bottom now, so the keyboard would cover it: `padding`
          on iOS lifts the whole sheet's foot by the keyboard's height; Android
          resizes the window itself, and `height` cooperates with that.
        */
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={[styles.sheet, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
        testID="palette-sheet"
      >
        {top ? (
          <View style={styles.topBar}>
            <View style={styles.topField}>
              <Icon name="search" size={16} color={colors.muted} />
              {field}
            </View>
            <PressRow accessibilityLabel="Cancel" onPress={onDismiss} style={styles.cancel} testID="palette-cancel">
              <Text style={styles.cancelWords}>Cancel</Text>
            </PressRow>
          </View>
        ) : (
          <PageTitle compact style={styles.title}>
            Search
          </PageTitle>
        )}
        <View style={styles.body}>{children}</View>
        {top ? null : (
          <View style={styles.bar}>
            <View style={styles.field}>
              <Icon name="search" size={18} />
              {field}
            </View>
            <CloseButton onPress={onDismiss} label="Close search" touch testID="palette-cancel" />
          </View>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The last row of a phone's search: a new note called what was typed. */
export function CreateRow({ name, onPress }: { name: string; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <PressRow accessibilityLabel={`Create ${name}`} onPress={onPress} style={styles.create} testID="palette-create">
      <Icon name="plus" size={20} />
      <Text numberOfLines={1} style={styles.createWords}>{`Create “${name}”`}</Text>
    </PressRow>
  );
}

/** The bottom bar's own field height (`ConsoleBottomBar`), so the two line up. */
const FIELD_HEIGHT = 50;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: colors.ground },
    title: {
      paddingHorizontal: space.x4,
      paddingTop: space.x4,
      paddingBottom: space.x2,
    },
    topBar: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingHorizontal: space.x4, paddingVertical: space.x2 },
    topField: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x1, height: layout.minTouchTarget, paddingLeft: space.x3, borderRadius: radii.control, backgroundColor: colors.chipFill },
    cancel: { height: layout.minTouchTarget, justifyContent: "center" },
    cancelWords: { fontSize: touchType.ui, color: colors.text },
    create: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: layout.phoneRow, paddingHorizontal: space.x4 },
    createWords: { flex: 1, fontSize: touchType.ui, color: colors.text },
    body: { flex: 1 },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingHorizontal: space.x3,
      paddingVertical: space.x2,
    },
    /* The one field, with no fill; typing goes to it the whole time, so its outline is the focused one. */
    field: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: space.x1,
      height: FIELD_HEIGHT,
      paddingLeft: space.x4,
      borderRadius: radii.control,
      borderWidth: 1,
      borderColor: colors.accent,
    },
  });
