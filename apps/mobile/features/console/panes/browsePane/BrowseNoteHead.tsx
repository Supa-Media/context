import type { Dispatch, SetStateAction } from "react";
import { View } from "react-native";
import { FrameIconButton } from "../../../app/AppFrame";
import { pageGutterFor } from "../../../app/frame";
import { useThemedStyles } from "../../../design/theme";
import type { useConsoleNav } from "../../ConsoleNavContext";
import { Breadcrumb } from "../../files/Breadcrumb";
import type { FileBrowser } from "../../files/browser";
import type { entryAt } from "../../files/tree";
import { makeStyles } from "./styles";
import type { FolderListingState } from "./useFolderListing";

/**
 * The pointer layout's header over a folder's page: `‹ ›`, the path and Share. A note has its own bar (`NoteBar`).
 *
 * THE PAGE'S OWN HEADER, NOT A TOOLBAR ACROSS THE TOP OF THE REGION. It has no fill and no rule: the crumbs are
 * indented to `pageGutterFor`, the sum the page under them spends, from the width this row is measured at, so the path
 * starts where the page's own first character does. Share does not move with it: it stays at the region's trailing
 * edge, and `gutter` pads the crumb alone rather than the row.
 */
export function BrowseNoteHead({
  files,
  selected,
  nav,
  headWidth,
  setHeadWidth,
  onShare,
  openCrumbMenu,
}: {
  files: FileBrowser;
  selected: NonNullable<ReturnType<typeof entryAt>>;
  nav: ReturnType<typeof useConsoleNav>;
  headWidth: number;
  setHeadWidth: Dispatch<SetStateAction<number>>;
  /** Share, or `undefined` for somebody who may not share this. */
  onShare: ((path: string) => void) | undefined;
  openCrumbMenu: FolderListingState["openCrumbMenu"];
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.noteHead} onLayout={(event) => setHeadWidth(event.nativeEvent.layout.width)}>
      <View style={[styles.crumb, { paddingLeft: pageGutterFor(headWidth) }]}>
        <Breadcrumb
          path={selected.path}
          /*
            `‹ ›` at the head of the path, as Obsidian has them: they walk between pages, so they belong to the page
            (owner, 2026-09-28). A phone has no breadcrumb; its way back is ‹ at the top left.
          */
          history={
            nav === null
              ? undefined
              : { canBack: nav.canBack, canForward: nav.canForward, onBack: nav.back, onForward: nav.forward }
          }
          onSelectFolder={files.select}
          onFolderMenu={openCrumbMenu}
        />
      </View>
      {/*
        Share is here, beside the page, and in the row's menu too: the menu is how you act on a folder you are not
        looking at, this is how you act on the one you are. Absent rather than disabled for anyone who is not the
        owner, and for anything read-only; the server refuses it regardless with `minimum: "owner"`. Who can see the
        folder is set inside the sheet (`ShareDialog`), never by a second control here.
      */}
      {onShare !== undefined && !selected.readOnly ? (
        <FrameIconButton icon="share" label="Share this" onPress={() => onShare(selected.path)} testID="browse-share" />
      ) : null}
    </View>
  );
}
