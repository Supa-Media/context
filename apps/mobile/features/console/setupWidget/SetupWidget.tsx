import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { pointerType as t, radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { AgentTiles } from "../../agentSetup/AgentTiles";
import type { SetupAgent } from "../../agentSetup/guides";
import type { GrantFacts } from "../../onboarding/tools";
import type { SetupRow, SetupView } from "./rules";

export interface SetupActions {
  onOpenStorage: () => void;
  /** Settings › Connections: every other client, and managing these two. */
  onOpenConnections: () => void;
  /** The guided setup for one agent (`?connect=`). */
  onOpenGuide: (agent: SetupAgent) => void;
  onPutAway: () => void;
}

/**
 * W-07 — the setup widget, floating bottom-right over the workspace.
 *
 * Four rows and their facts (`rules.ts`), a header that collapses it to one
 * line, Claude and ChatGPT as tiles under the last row — each opens its guide,
 * which ends by bringing over what the agent knows — and the canvas's exit
 * line at the foot. It sits over the note rather than in
 * the page so a person can read and write around it; collapsed, it is one line
 * high.
 *
 * Capped at the window's height (`widgetMaxHeight`) with its body scrolling,
 * so on a short window the header that collapses it stays on screen rather
 * than growing up past the top edge.
 */
export function SetupWidget({
  slug,
  view,
  actions,
  workspaceId,
  grants,
}: {
  slug: string;
  view: SetupView;
  actions: SetupActions;
  workspaceId: string;
  grants: readonly GrantFacts[] | undefined;
}) {
  const styles = useThemedStyles(makeStyles);
  const [open, setOpen] = useState(true);
  const { height } = useWindowDimensions();
  const toolsDone = view.rows.find((row) => row.key === "tools")?.state === "done";

  return (
    <View style={[styles.card, { maxHeight: widgetMaxHeight(height) }]} testID="setup-widget">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Set up @${slug}, ${view.done} of ${view.total} done`}
        onPress={() => setOpen((value) => !value)}
        style={styles.head}
        testID="setup-widget-toggle"
      >
        <Text style={styles.headTitle}>Set up @{slug}</Text>
        <Text style={styles.headCount} testID="setup-widget-count">
          {view.done} of {view.total} {open ? "⌃" : "⌄"}
        </Text>
      </Pressable>

      {open ? (
        <ScrollView style={styles.scroll}>
          {view.rows.map((row) => (
            <Row key={row.key} row={row} action={actionFor(row, actions)} />
          ))}
          <View style={styles.sub} testID="setup-tools">
            <AgentTiles workspaceId={workspaceId} grants={grants} onOpen={actions.onOpenGuide} />
            {toolsDone ? null : (
              <Text style={styles.subNote}>
                Cursor, Codex and others are in{" "}
                <TextLink
                  label="Settings › Connections"
                  onPress={actions.onOpenConnections}
                  style={{ fontSize: t.meta }}
                />
              </Text>
            )}
          </View>
          <View style={styles.foot}>
            <TextLink
              label="Take everything with you →"
              tone="quiet"
              onPress={actions.onOpenStorage}
              style={styles.footLink}
              testID="setup-widget-exit"
            />
            <TextLink
              label="Hide"
              tone="quiet"
              onPress={actions.onPutAway}
              style={styles.footLink}
              accessibilityLabel="Hide the setup checklist"
              testID="setup-widget-hide"
            />
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

/** The widget's gap from the window's edges. */
const WIDGET_MARGIN = 24;
/** The console's `+` (`CreateButton`): 56pt, 24pt from the corner the widget shares with it. */
const CREATE_BUTTON_SIZE = 56;
const CREATE_BUTTON_GAP = 12;

/**
 * How far above the bottom the host anchors the widget: over the `+`, never on it. Both sat 24pt from the same
 * corner, so the button covered the card's last row ("Take everything with you"), seen signed in on a preview,
 * 2026-11-21.
 */
export const WIDGET_BOTTOM = WIDGET_MARGIN + CREATE_BUTTON_SIZE + CREATE_BUTTON_GAP;

/** The tallest the widget may be in a window this high; the rest scrolls. */
export function widgetMaxHeight(windowHeight: number): number {
  return Math.max(0, windowHeight - WIDGET_BOTTOM - WIDGET_MARGIN);
}

function actionFor(row: SetupRow, actions: SetupActions): { label: string; onPress?: () => void } {
  switch (row.key) {
    case "handle":
      return { label: "Done" };
    case "storage":
      return { label: row.state === "done" ? "Open →" : "Set up →", onPress: actions.onOpenStorage };
    case "notes":
      return { label: row.state === "done" ? "Done" : "" };
    case "tools":
      return row.state === "done" ? { label: "Manage", onPress: actions.onOpenConnections } : { label: "" };
  }
}

function Row({ row, action }: { row: SetupRow; action: { label: string; onPress?: () => void } }) {
  const styles = useThemedStyles(makeStyles);
  // A done row is muted words; the current one is in text; the rest sit between.
  const body = (
    <>
      <View style={styles.rowText}>
        <Text
          style={[
            styles.rowTitle,
            row.state === "done" ? styles.rowTitleDone : row.state === "todo" ? styles.rowTitleTodo : null,
          ]}
        >
          {row.title}
        </Text>
        <Text style={styles.rowSub}>{row.sub}</Text>
      </View>
      {action.label ? (
        action.onPress ? (
          <Button label={action.label} kind="quiet" size="sm" onPress={action.onPress} />
        ) : (
          <Text style={styles.doneWord}>{action.label}</Text>
        )
      ) : null}
    </>
  );
  const style = styles.row;
  if (action.onPress === undefined) {
    return (
      <View style={style} testID={`setup-row-${row.key}`}>
        {body}
      </View>
    );
  }
  return (
    // The row is a press target for the whole line; its button inside is the
    // one that is announced, so the row is not a second button of its own.
    <Pressable
      role="presentation"
      onPress={action.onPress}
      style={style}
      testID={`setup-row-${row.key}`}
    >
      {body}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: {
      width: 340,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.control,
      backgroundColor: colors.surface2,
      overflow: "hidden",
      boxShadow: "0 8px 24px rgba(26,23,20,.10)",
    },
    scroll: { flexGrow: 0, flexShrink: 1 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    headTitle: { fontSize: t.ui, fontWeight: "600", color: colors.text },
    headCount: { fontSize: t.meta, color: colors.text2 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    rowText: { flex: 1, minWidth: 0, gap: 1 },
    rowTitle: { fontSize: t.ui, fontWeight: "600", color: colors.text },
    rowTitleTodo: { fontWeight: "500", color: colors.text2 },
    rowTitleDone: { fontWeight: "500", color: colors.muted },
    rowSub: { fontSize: t.meta, color: colors.text2 },
    doneWord: { fontSize: t.meta, color: colors.muted },
    sub: {
      paddingTop: space.x1,
      paddingBottom: 14,
      paddingHorizontal: 14,
      gap: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    subNote: { fontSize: t.meta, color: colors.muted },
    foot: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingVertical: 4,
      paddingHorizontal: 14,
    },
    footLink: { fontSize: t.meta },
  });
