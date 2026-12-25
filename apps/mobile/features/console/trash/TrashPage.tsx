import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { CloseButton } from "../../design/components/CloseButton";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { PageTitle } from "../../design/components/PageTitle";
import { Text } from "../../design/components/Text";
import { type Colors, useThemedStyles } from "../../design/theme";
import { space } from "../../design/tokens";
import { toFileError } from "../files/browser";
import { useObjectMoves } from "../files/useObjectMoves";
import { relativeTime } from "../format";
import type { TrashListing } from "./gatewayTrashList";
import { useTrashListing } from "./useTrashListing";
import {
  byLine,
  daysLeftLabel,
  erasedSoon,
  eraseLabel,
  fromLabel,
  groupTrash,
  trashCopy,
  trashName,
  type TrashItem,
} from "./trashCopy";
import { Loading } from "../../design/components/Loading";

/**
 * The Trash page (design A, Dev2 2026-10-17, project file `trash-page/`):
 * drawn where a note would be (`?trash=1`, `BrowseDocument`), so the tree
 * stays beside it. What goes soonest first, in bold red under "Erased this
 * week"; Restore on every row; no Delete forever (Dev2, 2026-10-14).
 *
 * The list is the workspace object's list through the gateway (or
 * `trash.listTrash` when the object is not the one to answer; see `useTrashListing`), which
 * shows only what this person could see before it was trashed. A refused list
 * shows no rows, only the unavailable line. Restore is the ordinary `restoreTrashEntry`; the row
 * leaves the list when the server says it is back, and a "Restored" line with
 * Open stays in its place until the page closes.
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
  const back = new Set(restored.map((item) => item.trash));
  const items = (listing?.items ?? []).filter((item) => !back.has(item.trash));
  const { soon, later } = groupTrash(items, now);

  const row = (item: TrashItem) => (
    <TrashRow
      key={item.trash}
      item={item}
      now={now}
      compact={compact}
      busy={restoring === item.trash}
      disabled={restoring !== null}
      onRestore={() => onRestore(item)}
      onOpen={item.kind === "file" ? () => onOpen(item.path) : undefined}
    />
  );

  return (
    <View style={styles.page} testID="trash-page">
      <View style={styles.head}>
        <View style={styles.headText}>
          <PageTitle compact={compact} level={1}>
            {trashCopy.heading}
          </PageTitle>
          <Text variant="hint" style={styles.lede}>
            {trashCopy.lede(listing?.keepDays ?? 30)}
            <Text variant="hint" style={styles.bold}>{trashCopy.ledeBold}</Text>
            {trashCopy.ledeEnd}
          </Text>
        </View>
        <CloseButton onPress={onClose} label={trashCopy.close} touch={compact} testID="trash-close" />
      </View>

      {failure !== null || refused ? (
        <Text variant="meta" style={styles.failure} testID="trash-failure">
          {failure ?? trashCopy.unavailable}
        </Text>
      ) : null}

      {restored.map((item) => (
        <View key={`back:${item.trash}`} style={styles.row} testID="trash-restored">
          <Icon name="check" size={14} />
          <View style={styles.rowText}>
            <Text variant="rowTitle" numberOfLines={1}>{trashName(item)}</Text>
            <Text variant="meta" style={styles.muted} numberOfLines={1}>
              {[trashCopy.restored, fromLabel(item.path)?.replace(/^from/, "to")].filter(Boolean).join(" ")}
            </Text>
          </View>
          <Button label={trashCopy.open} variant="dialog" onPress={() => onOpen(item.path)} testID="trash-open-restored" />
        </View>
      ))}

      {refused ? null : listing === undefined ? (
        <Loading words="Loading the trash" />
      ) : items.length === 0 ? (
        <Text variant="body" style={styles.muted} testID="trash-empty">
          {trashCopy.empty}
        </Text>
      ) : (
        <>
          {soon.length > 0 ? (
            <View style={styles.group}>
              <Text variant="eyebrow" style={styles.soonEyebrow} testID="trash-soon">
                {trashCopy.soon}
              </Text>
              {soon.map(row)}
            </View>
          ) : null}
          {later.length > 0 ? (
            <View style={styles.group}>
              <Text variant="eyebrow" style={styles.eyebrow} testID="trash-later">
                {trashCopy.later}
              </Text>
              {later.map(row)}
            </View>
          ) : null}
          {listing.more ? (
            <Text variant="meta" style={styles.muted}>
              {trashCopy.more}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

function TrashRow({
  item,
  now,
  compact,
  busy,
  disabled,
  onRestore,
  onOpen,
}: {
  item: TrashItem;
  now: number;
  compact: boolean;
  busy: boolean;
  disabled: boolean;
  onRestore: () => void;
  onOpen?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const soon = erasedSoon(item.eraseAt, now);
  const meta = compact
    ? [item.kind === "folder" ? trashCopy.notes(item.notes) : null, item.byYou ? "You" : (item.byName ?? "Someone"), fromLabel(item.path)]
        .filter(Boolean)
        .join(" · ")
    : [byLine(item), relativeTime(item.at, now), fromLabel(item.path)].filter(Boolean).join(" · ");
  const name = (
    <View style={styles.rowText}>
      <Text variant="rowTitle" numberOfLines={1}>
        {trashName(item)}
        {item.kind === "folder" && !compact ? <Text variant="meta" style={styles.muted}>{` · ${trashCopy.notes(item.notes)}`}</Text> : null}
      </Text>
      <Text variant="meta" style={styles.muted} numberOfLines={1}>
        {meta}
      </Text>
    </View>
  );
  return (
    <View style={styles.row} testID="trash-row">
      <Icon name={item.kind === "folder" ? "folder" : "file"} size={14} />
      {onOpen !== undefined ? (
        <Pressable role="link" accessibilityLabel={`Open ${trashName(item)}`} onPress={onOpen} style={styles.rowPress}>
          {name}
        </Pressable>
      ) : (
        <View style={styles.rowPress}>{name}</View>
      )}
      <Text variant="meta" style={soon ? styles.soonLabel : styles.muted} numberOfLines={1} testID="trash-days">
        {compact ? daysLeftLabel(item.eraseAt, now) : eraseLabel(item.eraseAt, now)}
      </Text>
      {compact && item.kind === "file" ? null : (
        <Button
          label={busy ? trashCopy.restoring : trashCopy.restore}
          variant="dialog"
          disabled={disabled}
          onPress={onRestore}
          leading={<Icon name="undo" size={12} />}
          testID="trash-restore"
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { paddingTop: space.x8, paddingBottom: space.x8, gap: space.x4 },
    head: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: space.x4 },
    headText: { flex: 1, minWidth: 0, gap: space.x2 },
    lede: { color: colors.chromeMuted },
    bold: { color: colors.critText, fontWeight: "700" },
    failure: { color: colors.critText },
    group: { gap: space.x1 },
    eyebrow: { color: colors.chromeMuted, marginTop: space.x2 },
    soonEyebrow: { color: colors.critText, marginTop: space.x2 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2, minWidth: 0 },
    rowPress: { flex: 1, minWidth: 0 },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    muted: { color: colors.chromeMuted },
    soonLabel: { color: colors.critText, fontWeight: "700" },
  });
