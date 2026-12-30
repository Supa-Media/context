import { Pressable, StyleSheet, View } from "react-native";
import { StatusIcon, type StatusTone } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { pointerType as t, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { WELCOME_ROUTE } from "../../../onboarding/route";
import type { GrantFacts } from "../../../onboarding/tools";
import { AgentTiles } from "../../../agentSetup/AgentTiles";
import type { SetupAgent } from "../../../agentSetup/guides";
import { appSectionHref } from "../../nav";
import type { SharedWelcome } from "../../sharedWelcome";

/**
 * B2-02, drawn: the intro band as a welcome, for somebody who has just joined.
 *
 * `text` is the intro's own sentence — what this reader cannot see or cannot
 * write — kept word for word under "You're in", because the reason the band
 * exists is that sentence, and a friendlier card that dropped it would be the
 * filtered listing with nobody saying so.
 */
export function SharedWelcomeCard({
  welcome,
  text,
  onDismiss,
  onNavigate,
  onConnectAgent,
  workspaceId,
  grants,
}: {
  welcome: SharedWelcome;
  text: string;
  onDismiss: () => void;
  onNavigate?: (href: string) => void;
  /** The guided setup for this workspace; without it, the row opens Connections. */
  onConnectAgent?: (agent: SetupAgent) => void;
  workspaceId?: string;
  /** BrowseNotices owns the personal subscription and the console fallback.
   * While either is pending, the tiles can still show saved progress. */
  grants?: readonly GrantFacts[];
}) {
  const styles = useThemedStyles(makeStyles);
  const go = (href: string) => (onNavigate === undefined ? undefined : () => onNavigate(href));
  return (
    <View style={styles.card} testID="browse-context-intro">
      <View style={styles.head}>
        <Text style={styles.title}>Welcome to {welcome.handle}</Text>
        <Text style={styles.role} testID="shared-welcome-role">
          {welcome.roleLabel}
        </Text>
      </View>

      <Row mark="ok" title="You're in" sub={text} />
      {onConnectAgent !== undefined && workspaceId !== undefined ? (
        <>
          <Row
            mark="track"
            title={`Connect your AI to ${welcome.handle}`}
            sub="So it knows what the team knows. Grok Build, Codex and others are in Connections."
            testID="shared-welcome-connect"
          />
          <View style={styles.tiles}>
            <AgentTiles workspaceId={workspaceId} grants={grants} onOpen={onConnectAgent} />
          </View>
        </>
      ) : (
        <Row
          mark="track"
          title="Connect a tool to your Context"
          sub="One endpoint reads every workspace you belong to."
          action="Open"
          onPress={go(appSectionHref("connections"))}
          testID="shared-welcome-connect"
        />
      )}
      {welcome.offerPersonal ? (
        <Row
          mark="quiet"
          title="Get a personal workspace of your own"
          sub="Alongside this one, whenever you like."
          action="Set up"
          onPress={go(WELCOME_ROUTE)}
          testID="shared-welcome-personal"
        />
      ) : null}

      <TextLink
        tone="quiet"
        onPress={onDismiss}
        style={{ fontSize: t.meta }}
        testID="browse-context-intro-dismiss"
        label="Dismiss when you're settled in"
      />
    </View>
  );
}

function Row({
  mark,
  title,
  sub,
  action,
  onPress,
  testID,
}: {
  mark: StatusTone;
  title: string;
  sub: string;
  action?: string;
  onPress?: () => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const body = (
    <>
      <View style={styles.mark}>
        <StatusIcon tone={mark} size={20} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text variant="rowSub" style={styles.rowSub}>
          {sub}
        </Text>
      </View>
      {action && onPress !== undefined ? <Text style={styles.action}>{action}</Text> : null}
    </>
  );
  if (onPress === undefined) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable accessibilityRole="link" onPress={onPress} style={styles.row} testID={testID}>
      {body}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    card: {
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      backgroundColor: colors.surface2,
      paddingVertical: space.x4,
      paddingHorizontal: space.x5,
      gap: space.x3,
      maxWidth: 560,
    },
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, flexWrap: "wrap" },
    title: { fontSize: t.h3, fontWeight: "600", color: colors.text },
    role: { fontSize: t.label, color: colors.text2 },
    row: { flexDirection: "row", alignItems: "flex-start", gap: space.x3 },
    tiles: { paddingLeft: 20 + space.x3 },
    mark: { width: 20 },
    rowText: { flex: 1, gap: 2 },
    rowTitle: { fontSize: t.ui, fontWeight: "600", color: colors.text },
    rowSub: { color: colors.text2 },
    action: { fontSize: t.ui, color: colors.noteLink },
  });
