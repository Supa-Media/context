/**
 * A folder's whole about note in a sheet from the bottom: what Read more
 * opens where the side panel has no room — a phone, a narrow window
 * (`AboutBlock.tsx`). The words are read here; Open as note goes to the
 * note's own page, where they are edited. A close button as well as the
 * scrim, since a swipe alone is out of reach of a screen reader.
 *
 * It is the shared `Dialog` (Urkel's dialog sweep, Dec 6, 2026): a sheet on a
 * phone and a centred card in a narrow desktop window, with the shared
 * corners, title and × rather than a hand-built sheet with a grabber nothing
 * could drag.
 */

import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { Button } from "../../../design/components/Button";
import { Dialog, DialogActions } from "../../../design/components/Dialog";
import type { FolderListSource } from "../listBlock/model";
import { PanelBody } from "./panel/PanelBody";

export function AboutSheet({
  path,
  title,
  source,
  onOpenNote,
  onClose,
}: {
  path: string;
  title: string;
  source: FolderListSource | undefined;
  /** The note's own page. */
  onOpenNote: (path: string) => void;
  onClose: () => void;
}) {
  const [width, setWidth] = useState(0);
  return (
    <Dialog title={`About ${title}`} onClose={onClose} closable testID="about-sheet">
      <ScrollView style={styles.scroll} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        <PanelBody
          source={source}
          path={path}
          title={title}
          width={width > 0 ? width : 340}
          onOpenNote={(to) => {
            onClose();
            onOpenNote(to);
          }}
        />
      </ScrollView>
      <DialogActions>
        <Button
          label="Open as note"
          variant="dialogPrimary"
          onPress={() => {
            onClose();
            onOpenNote(path);
          }}
          testID="about-sheet-open"
        />
      </DialogActions>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
});
