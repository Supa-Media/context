import { useEffect } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { writeClipboard } from "../../design/clipboard";
import { Icon } from "../../design/components/Icon";
import type { IconName } from "../../design/components/icons/names";
import { Menu } from "../../design/components/Menu";
import type { Anchor } from "../../design/components/popoverPlacement";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { HeldLink } from "./linkHold";
import { liftTap } from "./liftTap";
import type { EditorControls } from "./liveEditorWeb/contract";
import type { MenuItem } from "./menuItem";
import type { NoteLinkOpen } from "./noteLinks";
import { webUrl } from "./webUrl";

export type LinkHoldAction = "open" | "edit" | "copy" | "remove";

/** Which rows a held link's menu offers: editing only where the note can be changed. */
export function linkHoldActions(link: HeldLink, editable: boolean): LinkHoldAction[] {
  return [
    ...(link.missing === undefined ? (["open"] as const) : []),
    ...(editable ? (["edit"] as const) : []),
    ...(link.url === undefined ? [] : (["copy"] as const)),
    ...(editable && link.removable ? (["remove"] as const) : []),
  ];
}

/**
 * What each row does. Open goes where a tap on the link goes; Edit link hands
 * the link's words to the Link sheet (`ask`), whose pick replaces the link.
 */
export function runLinkHold(
  action: LinkHoldAction,
  link: HeldLink,
  to: {
    controls: EditorControls | null;
    openNote?: (path: string, mode: NoteLinkOpen, anchor?: string) => void;
    ask: (text: string) => void;
  },
): void {
  switch (action) {
    case "open":
      if (link.path !== undefined) to.openNote?.(link.path, "foreground", link.anchor);
      else if (link.url !== undefined && webUrl(link.url) === link.url) void Linking.openURL(link.url).catch(() => {});
      return;
    case "edit":
      to.controls?.editLink(to.ask);
      return;
    case "copy":
      if (link.url !== undefined) void writeClipboard(link.url);
      return;
    case "remove":
      to.controls?.unlink();
      return;
  }
}

const ROWS: Record<LinkHoldAction, { label: string; icon: IconName }> = {
  open: { label: "Open", icon: "openTab" },
  edit: { label: "Edit link", icon: "pencil" },
  copy: { label: "Copy link", icon: "copy" },
  remove: { label: "Remove link", icon: "close" },
};

/**
 * Holding a link in a note (owner, 2026-11-09): the link's words and where it
 * goes sit at the top of a menu, and the menu opens where the link was held.
 * Tapping the heading opens the link, as a tap on the link itself does; the
 * rows are the shared `Menu` (UI guide 3-components, Menu). See `linkHold.ts`
 * for the gesture.
 */
export function LinkHoldMenu({
  link,
  editable,
  anchor,
  onRun,
  onDismiss,
}: {
  link: HeldLink;
  editable: boolean;
  /** Where the link was held. Absent where the caller does not know, and the menu then sits at the top. */
  anchor?: Anchor;
  onRun: (action: LinkHoldAction) => void;
  onDismiss: () => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  useEffect(liftTap, []);
  const where = link.url ?? link.path ?? "";
  const actions = linkHoldActions(link, editable);
  const items: MenuItem<LinkHoldAction>[] = actions.map((action) => ({
    id: action,
    label: ROWS[action].label,
    danger: action === "remove",
    testID: `link-hold-${action}`,
    leading: <Icon name={ROWS[action].icon} size={16} color={action === "remove" ? colors.critText : colors.text} />,
  }));
  const header = (
    <Pressable
      onPress={() => {
        onDismiss();
        onRun("open");
      }}
      accessibilityRole="button"
      accessibilityLabel={`Open ${link.label}`}
      style={styles.head}
      testID="link-hold-card"
    >
      <View style={styles.cardHead}>
        <Icon name="link" size={18} color={colors.accent} />
        <Text variant="rowTitle" numberOfLines={2} style={styles.label}>
          {link.label}
        </Text>
      </View>
      {where === "" || where === link.label ? null : (
        <Text variant="rowSub" numberOfLines={2} style={styles.where} testID="link-hold-where">
          {where}
        </Text>
      )}
    </Pressable>
  );
  return (
    <Menu<LinkHoldAction>
      items={items}
      {...(anchor === undefined ? {} : { anchor })}
      sheet={{ items, header }}
      onSelect={onRun}
      onDismiss={onDismiss}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { padding: space.x3 },
    cardHead: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    label: { flex: 1, color: colors.text },
    where: { color: colors.muted, marginTop: space.x1 },
  });
