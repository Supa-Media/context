import { useEffect, useMemo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { editedLabel } from "../../../design/components/PaletteResultRow";
import { space } from "../../../design/tokens";
import { FlowButton, FlowFoot } from "../../../flow/Flow";
import { BACK_LABEL, NOT_FOUND_TITLE, SIMILAR_HEADING, nearestFolder, quotedWords, searchWords, similarNotes } from "../../files/notFound";
import { baseName, displayName, folderLabel, parentPath } from "../../files/paths";
import type { FolderListing } from "../../files/types";
import { PaperContext, RowButton, SettingsGroup, SettingsPage, SettingsRow } from "../../settings/rows/SettingsRow";
import { anchorFromEvent } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { DocumentPage } from "./DocumentPage";

/**
 * A note that was asked for and is not there, drawn where it would be.
 *
 * The sibling of `UnreadableNote`. It replaced "That file does not exist." in
 * the notice band over a `NoteLoading` skeleton that went on pulsing with
 * nothing in flight, which a teammate waited thirty seconds on (Dev,
 * 2026-11-03). One message, in the page, and the ways out: the similarly
 * named notes beside where it was, a search for its name, its folder, back.
 *
 * It is drawn as settings-style rows: what was asked for, then each way out
 * with its own button.
 *
 * `FILE_NOT_FOUND` is also the answer for a note the viewer may not see, so
 * the words cover both and everything offered comes from listings the viewer
 * already has (`../../files/notFound.ts`).
 */
export function NotFoundNote({
  path,
  workspace,
  rootLabel,
  listings,
  ensureListing,
  onOpen,
  onSearch,
  onCreate,
  onBack,
  notices,
}: {
  /** The path that was asked for. */
  path: string;
  /** `@slug`, as the address named it. */
  workspace: string | null;
  /** What the root is called, for "Open <it>" when the nearest folder is the root. */
  rootLabel: string;
  listings: Readonly<Record<string, FolderListing | undefined>>;
  ensureListing: (path: string) => void;
  onOpen: (path: string) => void;
  onSearch?: (words: string) => void;
  /** Make the note at this address, unless one has the name. Absent where this person can't. `at` is the button, for a menu to open from. */
  onCreate?: (at?: Anchor) => void;
  /** Absent where there is nowhere to go back to, or on a phone, which has its own ‹. */
  onBack?: () => void;
  notices?: ReactNode;
}) {
  const nearest = nearestFolder(path, listings);
  // The nearest folder is one the viewer's own tree names, so asking for its notes tells nothing.
  const loaded = listings[nearest] !== undefined;
  useEffect(() => {
    if (!loaded) ensureListing(nearest);
  }, [loaded, nearest, ensureListing]);
  const suggestions = useMemo(() => similarNotes(path, nearest, listings), [path, nearest, listings]);
  const words = searchWords(path);
  const folderName = nearest === "" ? rootLabel : folderLabel(baseName(nearest));
  const folder = parentPath(path).replace(/\/$/, "");
  const where = [workspace, folder === "" ? null : folder].filter((part) => part !== null).join(" · ");

  return (
    <DocumentPage measure="note">
      {notices}
      <View style={styles.page} testID="note-not-found">
        <PaperContext.Provider value="noteSheet">
          <SettingsPage title={NOT_FOUND_TITLE}>
            <SettingsGroup>
              <SettingsRow icon="note" title={displayName(baseName(path))} value={where === "" ? null : where} wrap testID="note-not-found-address" />
              {/* Only in a folder that is there: making it would refuse, or leave a folder behind. */}
              {onCreate === undefined || folder !== nearest ? null : (
                <SettingsRow
                  icon="plus"
                  title="Create this note"
                  value={`In ${folder === "" ? rootLabel : folderLabel(baseName(folder))}`}
                  control={<RowButton label="Create" accessibilityLabel={`Create ${displayName(baseName(path))}`} onPress={(event) => onCreate(anchorFromEvent(event))} testID="note-not-found-create" />}
                />
              )}
              {onSearch === undefined || words === "" ? null : (
                <SettingsRow
                  icon="search"
                  title="Search for it"
                  value={quotedWords(words)}
                  control={<RowButton label="Search" accessibilityLabel={`Search for ${words}`} onPress={() => onSearch(words)} testID="note-not-found-search" />}
                />
              )}
              <SettingsRow
                icon={nearest === "" ? "home" : "folder"}
                title={folderName}
                value="Its notes"
                control={<RowButton label="Open" accessibilityLabel={`Open ${folderName}`} onPress={() => onOpen(nearest)} testID="note-not-found-folder" />}
              />
            </SettingsGroup>
            {suggestions.length === 0 ? null : (
              <SettingsGroup title={SIMILAR_HEADING} testID="note-not-found-similar">
                {suggestions.map((entry, index) => {
                  const name = displayName(entry.name);
                  return (
                    <SettingsRow
                      key={entry.path}
                      icon="note"
                      title={name}
                      value={entry.updatedAt === undefined ? folderName : `${folderName} · ${editedLabel(entry.updatedAt)}`}
                      opens={{ label: `Open ${name}`, onPress: () => onOpen(entry.path), testID: `note-not-found-similar-${index}` }}
                    />
                  );
                })}
              </SettingsGroup>
            )}
            {onBack === undefined ? null : (
              <FlowFoot>
                <FlowButton label={BACK_LABEL} onPress={onBack} testID="note-not-found-back" />
              </FlowFoot>
            )}
          </SettingsPage>
        </PaperContext.Provider>
      </View>
    </DocumentPage>
  );
}

const styles = StyleSheet.create({ page: { paddingVertical: space.x6 } });
