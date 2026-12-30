import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { BackButton } from "../../design/components/BackButton";
import { CloseButton } from "../../design/components/CloseButton";
import { Button } from "../../design/components/Button";
import { EmptyState } from "../../design/components/EmptyState";
import { ListGroup, ListRow, RowFact } from "../../design/components/ListRow";
import { PageTitle } from "../../design/components/PageTitle";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { type Colors, useThemedStyles } from "../../design/theme";
import { pointerType, space, touchType } from "../../design/tokens";
import { toFileError } from "../files/browser";
import { useObjectMoves } from "../files/useObjectMoves";
import type { TrashListing } from "./gatewayTrashList";
import { useTrashListing } from "./useTrashListing";
import {
  backLabel,
  daysLeftLabel,
  deletedLine,
  erasedSoon,
  eraseLabel,
  sentence,
  soonestFirst,
  trashCopy,
  trashName,
  type TrashItem,
} from "./trashCopy";
import { Loading } from "../../design/components/Loading";

/**
 * The Trash page (Dev2, 2026-12-29, replacing design A of 2026-10-17): drawn
 * where a note would be (`?trash=1`, `BrowseDocument`), so the tree stays
 * beside it. One list, what goes soonest first, with an amber clock in its
 * last week; Restore in the same place on every row, a phone's included; no
 * Delete forever (Dev2, 2026-10-14).
 *
 * The list is the workspace object's list through the gateway (or
 * `trash.listTrash` when the object is not the one to answer; see `useTrashListing`), which
 * shows only what this person could see before it was trashed. A refused list
 * shows the unavailable line, and only the rows put back from here. Restore is the ordinary `restoreTrashEntry`; the row
 * stays where it is when the server says it is back, saying so with Open in
 * Restore's place, until the page closes.
 */
export function TrashPage({
  workspaceId,
  compact,
  onOpen,
  onClose,
}: {
  workspaceId: string;
  compact: boolean;
  /** Open a note (a trashed one opens read-only, with Restore) or a restored folder. */
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const { listing, refused } = useTrashListing(workspaceId);
  const restoreAction = useAction(api.functions.files.restoreTrashEntry);
  const objectMoves = useObjectMoves();
  const [restoring, setRestoring] = useState<string | null>(null);
  const [restored, setRestored] = useState<TrashItem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const restore = (item: TrashItem) => {
    if (restoring !== null) return;
    setRestoring(item.trash);
    setFailure(null);
    // The object's gateway route when it serves this workspace, else the action (see `useObjectMoves`).
    void objectMoves.restore(workspaceId, { from: item.trash, to: item.path })
      .then((answer) => answer ?? restoreAction({ workspaceId: workspaceId as Id<"workspaces">, from: item.trash, to: item.path }))
      .then(() => setRestored((done) => [...done, item]))
      .catch((error: unknown) => setFailure(toFileError(error).message))
      .finally(() => setRestoring(null));
  };

  return (
    <TrashView compact={compact} listing={listing} refused={refused} failure={failure} restored={restored} restoring={restoring} now={now} onRestore={restore} onOpen={onOpen} onClose={onClose} />
  );
}

/** What the page draws, given its list: apart from the reads, so the test page can show it (`?screen=trash`). */
export function TrashView({
  compact,
  listing,
  refused = false,
  failure = null,
  restored,
  restoring,
  now,
  onRestore,
  onOpen,
  onClose,
}: {
  compact: boolean;
  /** Undefined while it is being read. */
  listing: TrashListing | undefined;
  refused?: boolean;
  failure?: string | null;
  /** Put back while the page was open. */
  restored: readonly TrashItem[];
  /** The `trash` path being put back now. */
  restoring: string | null;
  now: number;
  onRestore: (item: TrashItem) => void;
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { height } = useWindowDimensions();
  const back = new Set(restored.map((item) => item.trash));
  // The server's list drops what went back; the page keeps its row until it closes.
  const items = soonestFirst([...restored, ...(refused ? [] : listing?.items ?? []).filter((item) => !back.has(item.trash))]);
  const keepDays = listing?.keepDays ?? 30;
  const failed = failure !== null || refused;
  const empty = !failed && listing !== undefined && items.length === 0;
  // The way out: a close beside the tree, and on a phone, where this is a page of its own, the way back.
  const leave = compact ? <BackButton to="Home" touch alone onPress={onClose} testID="trash-close" /> : (
    <View style={styles.close}>
      <CloseButton onPress={onClose} label={trashCopy.close} testID="trash-close" />
    </View>
  );

  if (empty) {
    return (
      <View style={[styles.page, compact && styles.pagePhone]} testID="trash-page">
        {leave}
        <View style={[styles.empty, compact && styles.emptyPhone, { minHeight: Math.max(EMPTY_MIN, height - (compact ? EMPTY_ROOM_PHONE : EMPTY_ROOM)) }]}>
          <EmptyState icon="trash" level={1} headline={trashCopy.empty} detail={trashCopy.emptyDetail(keepDays)} testID="trash-empty" />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.page, compact && styles.pagePhone]} testID="trash-page">
      {compact ? leave : null}
      <View style={[styles.head, !compact && styles.headWide]}>
        <View style={styles.headText}>
          <PageTitle compact={compact} level={1}>
            {trashCopy.heading}
          </PageTitle>
          <Text variant="hint" style={[styles.lede, compact && styles.ledePhone]}>
            {trashCopy.lede(keepDays)}
          </Text>
        </View>
        {compact ? null : leave}
      </View>

      {failed ? (
        <Text variant="meta" role="alert" style={styles.failure} testID="trash-failure">
          {failure ?? trashCopy.unavailable}
        </Text>
      ) : null}

      {items.length === 0 ? (
        refused ? null : listing === undefined ? (
          <Loading words="Loading the trash" />
        ) : (
          <Text variant="meta" style={styles.muted} testID="trash-empty">
            {trashCopy.empty}
          </Text>
        )
      ) : (
        <>
          <ListGroup testID="trash-list">
            {items.map((item) => (
              <TrashRow
                key={item.trash}
                item={item}
                now={now}
                compact={compact}
                back={back.has(item.trash)}
                busy={restoring === item.trash}
                disabled={restoring !== null}
                onRestore={() => onRestore(item)}
                onOpen={() => onOpen(item.path)}
              />
            ))}
          </ListGroup>
          {listing?.more && !refused ? (
            <Text variant="meta" style={styles.muted}>
              {trashCopy.more}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

/** The empty page's words sit in the middle of the screen: its height, less what is above and below them, never under this. */
const EMPTY_MIN = 280;
const EMPTY_ROOM = 260;
const EMPTY_ROOM_PHONE = 288;

function TrashRow({
  item,
  now,
  compact,
  back,
  busy,
  disabled,
  onRestore,
  onOpen,
}: {
  item: TrashItem;
  now: number;
  compact: boolean;
  /** Put back while the page was open. */
  back: boolean;
  busy: boolean;
  disabled: boolean;
  onRestore: () => void;
  onOpen: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const name = trashName(item);
  const soon = erasedSoon(item.eraseAt, now);
  const when = back ? trashCopy.restored : compact ? daysLeftLabel(item.eraseAt, now) : eraseLabel(item.eraseAt, now);
  const rest = back ? backLabel(item.path) : deletedLine(item);
  const status = back || soon ? (
    <StatusWords tone={back ? "ok" : "waiting"} numberOfLines={1} style={styles.whole}>
      {when}
    </StatusWords>
  ) : (
    <RowFact>{when}</RowFact>
  );
  const does = back ? trashCopy.open : busy ? trashCopy.restoring : trashCopy.restore;
  return (
    <ListRow
      icon={item.kind === "folder" ? "folder" : "file"}
      title={name}
      oneLine
      stacked
      sub={
        compact ? (
          <>
            {status}
            <RowFact>{sentence(rest)}</RowFact>
          </>
        ) : (
          <View style={styles.facts}>
            <View style={styles.whole}>{status}</View>
            <RowFact>·</RowFact>
            <View style={styles.rest}>
              <RowFact>{rest}</RowFact>
            </View>
          </View>
        )
      }
      button={
        <Button
          label={does}
          accessibilityLabel={`${does} ${name}`}
          kind="quiet"
          size="sm"
          disabled={!back && disabled}
          onPress={back ? onOpen : onRestore}
          testID={back ? "trash-open-restored" : "trash-restore"}
        />
      }
      role="link"
      label={`Open ${name}, ${when}, ${rest}`}
      // A folder in the trash has no page to open; a note opens read-only.
      onPress={back || item.kind === "file" ? onOpen : undefined}
      testID={back ? "trash-restored" : "trash-row"}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flexGrow: 1, paddingTop: space.x8, paddingBottom: space.x8, gap: space.x5 },
    pagePhone: { paddingTop: 0 },
    head: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: space.x4 },
    headWide: { marginBottom: space.x1 },
    headText: { flex: 1, minWidth: 0, gap: space.x2 },
    // Its × lines up with the ends of the rows' buttons, so the drawing's empty side hangs outside the column.
    close: { flexDirection: "row", justifyContent: "flex-end", marginRight: -10 },
    empty: { flexGrow: 1, justifyContent: "center" },
    // `EmptyState` keeps its own margin, which the page's would double.
    emptyPhone: { marginHorizontal: -space.x4 },
    lede: { fontSize: pointerType.ui, lineHeight: 20, color: colors.muted },
    ledePhone: { fontSize: touchType.ui, lineHeight: 24 },
    failure: { color: colors.critText },
    muted: { color: colors.muted },
    facts: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
    // How long it has is never the part that is cut.
    whole: { flexShrink: 0 },
    rest: { flexShrink: 1, minWidth: 0 },
  });
