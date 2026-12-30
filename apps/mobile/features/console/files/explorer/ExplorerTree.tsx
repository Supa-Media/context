import { ScrollView, View } from "react-native";
import { PressRow } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { radii } from "../../../design/tokens";
import { useThemedStyles } from "../../../design/theme";
import type { FileBrowser } from "../browser";
import { relabelled } from "../linkedTitle";
import { FileTree } from "../FileTree";
import { NO_PICK } from "../selection";
import { makeStyles } from "./styles";
import type { ExplorerState } from "./useExplorer";
import { useChatHomeTitles, withChatHomeTitles, withChatIcons } from "../chatHomeTitles";
import { useLeaveFullPages } from "../../layout/leaveFullPage";
import { useTrashRoute } from "../../trash/TrashRouteContext";
import { PlaceIcon } from "../jobIcons/JobIcon";
import { HereMark } from "../../../design/components/HereMark";
import { useFlagWhereConnected } from "../../../flags/useFlag";

/**
 * The scrolling body of the column: the tree, or the flat ranked list a
 * filter turns it into, and the empty space under the last row. The state is
 * `Explorer`'s; this draws it.
 */
const STEADY_FOOTER_FLAG = "app.load-speed-steady-explorer";

export function ExplorerTree({
  files,
  query,
  contextLabel,
  matches,
  rows,
  select,
  setPicked,
  openMenu,
  onPick,
  dragHandlers,
  dropTarget,
  carried,
  gap,
  markedPaths,
  agentMarks,
  background,
  onAddFolder,
  onIconPress,
}: {
  files: FileBrowser;
  query: string;
  contextLabel: string;
  matches: ExplorerState["matches"];
  rows: ExplorerState["rows"];
  select: ExplorerState["select"];
  setPicked: ExplorerState["setPicked"];
  openMenu: ExplorerState["openMenu"];
  onPick: ExplorerState["onPick"];
  dragHandlers: ExplorerState["dragHandlers"];
  dropTarget: ExplorerState["dropTarget"];
  carried: ExplorerState["carried"];
  gap: ExplorerState["gap"];
  markedPaths: ExplorerState["markedPaths"];
  agentMarks: ExplorerState["agentMarks"];
  background: ExplorerState["background"];
  /** "Add a folder", after the last root row. Absent where nobody may make one. */
  onAddFolder?: () => void;
  /** A folder's icon was clicked: open its picker there. Absent where nobody may change one. */
  onIconPress?: (path: string, anchor: { x: number; y: number }) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const titles = useChatHomeTitles();
  const leaveFullPages = useLeaveFullPages();
  const trash = useTrashRoute();
  const steadyFooter = useFlagWhereConnected(STEADY_FOOTER_FLAG);
  const tree = (
    <>
      {files.loading ? (
        <Text variant="treeMeta" style={styles.status}>
          Reading your bucket…
        </Text>
      ) : matches !== null ? (
        matches.length === 0 ? (
          <Text variant="treeMeta" style={styles.status}>
            Nothing here matches “{query}”. This filters the tree you have open;
            search {contextLabel} itself from the search box.
          </Text>
        ) : (
          matches.map((match) => (
            <PressRow
              key={match.item.id}
              accessibilityLabel={match.item.label}
              selected={files.selectedPath === match.item.id}
              onPress={() => select(match.item.id)}
              onIntent={() => files.prefetch?.(match.item.id)}
              radius={radii.sm}
              style={styles.match}
              hoverStyle={styles.matchHover}
              selectedStyle={styles.matchOn}
            >
              <Text variant="tree" numberOfLines={1}>
                {match.item.label}
              </Text>
              {match.item.detail ? (
                <Text variant="treeMeta" numberOfLines={1} style={styles.matchDetail}>
                  {match.item.detail}
                </Text>
              ) : null}
            </PressRow>
          ))
        )
      ) : (
        <FileTree
          rows={withChatHomeTitles(relabelled(rows, files.titleEdit), titles)}
          onSelect={select}
          onToggle={(path) => {
            setPicked(NO_PICK);
            files.toggleFolder(path);
            files.select(path);
            // A folder's row toggles rather than selects, so it leaves Agent Mail, the map or the trash here too (Dev,
            // 2026-11-26: "I clicked on the bots folder on the left and it did not go back to the bots screen").
            leaveFullPages();
          }}
          onMenu={openMenu}
          onPick={onPick}
          drag={dragHandlers}
          dropTarget={dropTarget}
          carried={carried}
          gap={gap}
          pendingStateFor={files.pending?.stateFor}
          markedPaths={markedPaths}
          agentMarks={agentMarks}
          workspaceId={files.contextId}
          iconOf={withChatIcons(files.iconOf, titles)}
          onIconPress={onIconPress}
          onIconIntent={onIconPress === undefined || files.suggestIcon === undefined ? undefined : (path) => void files.suggestIcon!(path, "context")}
          onIntent={files.prefetch}
        />
      )}
    </>
  );

  /*
    Trash, the file list's last row (Steve, Dec 9; the approved mock draws
    it after archive, Tex blue like the built-in folders). Like "Add a
    folder" it is not a row of the tree: it opens the Trash page. Where it
    is open its name sits on the "where you are" highlighter. Not drawn
    while a filter has taken the tree's place, or before the root loads.
  */
  const trashRow = trash === undefined || files.loading || matches !== null ? null : (
    <PressRow
      accessibilityLabel="Trash"
      selected={trash.open}
      onPress={trash.open ? trash.closeTrash : trash.openTrash}
      radius={radii.sm}
      style={styles.addFolder}
      hoverStyle={styles.addFolderHover}
      testID="explorer-trash"
    >
      <View style={styles.addFolderGlyph}>
        <PlaceIcon place="trash" size={16} />
      </View>
      {trash.open ? (
        <HereMark seed="trash" group="tree" testID="explorer-trash-here">
          <Text variant="tree" style={styles.trashLabelOpen}>
            trash
          </Text>
        </HereMark>
      ) : (
        <Text variant="tree" style={styles.trashLabel}>
          trash
        </Text>
      )}
    </PressRow>
  );

  const addRow = onAddFolder === undefined || files.loading || matches !== null ? null : (
    <PressRow
      accessibilityLabel="Add a folder"
      onPress={onAddFolder}
      radius={radii.sm}
      style={styles.addFolder}
      hoverStyle={styles.addFolderHover}
      testID="explorer-add-folder"
    >
      <View style={styles.addFolderGlyph}>
        <Icon name="folderPlus" size={14} />
      </View>
      <Text variant="tree" style={styles.addFolderLabel}>
        Add a folder
      </Text>
    </PressRow>
  );

  /*
    The empty space under the last row, as a target rather than as dead
    pixels.

    It is the largest area of this column on any context that does not
    fill the window, and right-clicking it had no answer at all — so the
    browser's menu opened over the file tree, offering Save As and
    Translate to Page on a listing of somebody's notes.

    It is a filler rather than a listener on the scroll view because the
    rows must keep their own gesture: this sits *behind* them and a row's
    handler stops propagation before it ever reaches here. `flexGrow` is
    what makes it the rest of the column rather than a strip; there is no
    minimum, because on a tree that already fills the height there is
    genuinely no background to click.
  */
  const backgroundFiller = <View style={styles.background} ref={background.ref} collapsable={false} />;

  if (steadyFooter) {
    // The footer rows sit outside the scrolling tree, so rows arriving late above cannot move them while a page loads.
    return (
      <View style={styles.explorerTree}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          role="navigation"
          aria-label="Folders and notes"
          testID="explorer-tree"
        >
          {tree}
          {backgroundFiller}
        </ScrollView>
        {trashRow}
        {addRow}
      </View>
    );
  }
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      // A place to go from, not an ARIA tree: its rows are buttons that say open or closed, reached by Tab.
      role="navigation"
      aria-label="Folders and notes"
      testID="explorer-tree"
    >
      {tree}
      {trashRow}
      {addRow}
      {backgroundFiller}
    </ScrollView>
  );
}
