import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { FlowLabel } from "../../design/components/FlowPage";
import { StatusWords, type StatusTone } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useCopy } from "../../design/useCopy";
import { fonts, leading, radii, space } from "../../design/tokens";
import { pointerType as t } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { MCP_ENDPOINT } from "../../console/placeholderData";
import { ENDPOINT_NOTE, INSTALL_COMMAND, INSTALL_NOTE, TIER_NOTE } from "../agents";

/**
 * A-07 — Connections, as an onboarding step.
 *
 * Coding agents get one installer command; the endpoint remains for apps that
 * command cannot reach. Below it, the clients the guides cover — Claude
 * Desktop and ChatGPT — each carry their own status words and a link into the
 * setup walkthrough. Other MCP-speaking clients are named but not called out;
 * the endpoint works for them the same way, and pretending otherwise would be
 * inventing an integration where there is only a URL.
 */
export type ClientStatus = "not-connected" | "connecting" | "connected" | "grant-pending";

export interface ClientRow {
  key: "claude-desktop" | "chatgpt" | "cursor" | "codex" | "notion-ai";
  name: string;
  status: ClientStatus;
  /** Whether the guide has a dedicated screen. */
  hasGuide: boolean;
}

export function ConnectionsStep({
  clients,
  onOpenGuide,
  onSkip,
}: {
  clients: readonly ClientRow[];
  onOpenGuide: (client: ClientRow["key"]) => void;
  onSkip: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View>
      <Text variant="rowSub" style={styles.lede}>
        Add Context to one of the AI tools you already use. Each row turns
        green once that tool has signed in and made its first call.
      </Text>

      <FlowLabel>In your coding agents</FlowLabel>
      <CopyBox value={INSTALL_COMMAND} label="Copy the install command" testID="welcome-connections-install" />
      <Text variant="foot" style={styles.hint}>
        {INSTALL_NOTE}
      </Text>

      <FlowLabel>Your MCP endpoint</FlowLabel>
      <CopyBox value={MCP_ENDPOINT} label="Copy your MCP endpoint" testID="welcome-connections-endpoint" />
      <Text variant="foot" style={styles.hint}>
        {ENDPOINT_NOTE}
      </Text>

      <FlowLabel>Clients we have a guide for</FlowLabel>
      <View style={styles.list}>
        {clients.map((client) => (
          <ClientRowView
            key={client.key}
            client={client}
            onPress={() => onOpenGuide(client.key)}
          />
        ))}
      </View>

      <Text variant="foot" style={styles.hint}>
        {TIER_NOTE}
      </Text>

      <View style={styles.footRow}>
        {clients.some((client) => client.status === "connected") ? (
          <Button
            label="Continue"
            kind="primary"
            size="lg"
            style={styles.fullWidth}
            onPress={onSkip}
            testID="welcome-connections-continue"
          />
        ) : (
          <TextLink label="Skip for now" tone="quiet" onPress={onSkip} testID="welcome-connections-continue" />
        )}
        <Text variant="foot" style={styles.footHint}>
          You can come back to this from Settings › Connections.
        </Text>
      </View>
    </View>
  );
}

/** A copyable value, monospace in a hairline box, with a quiet copy button. */
function CopyBox({ value, label, testID }: { value: string; label: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const { label: buttonLabel, copy } = useCopy(value);
  return (
    <View style={styles.copyBox} testID={testID}>
      <Text variant="mono" style={styles.copyValue} selectable>
        {value}
      </Text>
      <Button
        label={buttonLabel}
        accessibilityLabel={label}
        kind="quiet"
        size="sm"
        onPress={copy}
        testID={`${testID}-copy`}
      />
    </View>
  );
}

function ClientRowView({
  client,
  onPress,
}: {
  client: ClientRow;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { words, tone, cta } = statusFor(client.status);
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.rowName}>{client.name}</Text>
        {client.hasGuide ? null : (
          <Text variant="foot" style={styles.rowNote}>
            MCP-native. Paste the endpoint into its MCP settings.
          </Text>
        )}
      </View>
      {client.hasGuide ? (
        <View style={styles.rowAction}>
          <StatusWords tone={tone}>{words}</StatusWords>
          <Button label={cta} kind="quiet" size="sm" onPress={onPress} />
        </View>
      ) : (
        <StatusWords tone={tone}>{words}</StatusWords>
      )}
    </View>
  );
}

function statusFor(status: ClientStatus): {
  words: string;
  tone: StatusTone;
  cta: string;
} {
  switch (status) {
    case "connected":
      return { words: "Connected", tone: "ok", cta: "Open guide" };
    case "connecting":
      return { words: "Waiting", tone: "waiting", cta: "Continue setup" };
    case "grant-pending":
      return { words: "Grant pending", tone: "waiting", cta: "Approve" };
    case "not-connected":
      return { words: "Not connected", tone: "quiet", cta: "Set up" };
  }
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    lede: { marginBottom: space.x3, lineHeight: leading(12.5, 1.7), color: colors.text2 },
    hint: { marginTop: space.x1, color: colors.muted, lineHeight: leading(12.5, 1.6) },
    copyBox: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: space.x3,
      paddingVertical: space.x2,
      paddingLeft: space.x4,
      paddingRight: space.x2,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.control,
    },
    // The whole command shows: it wraps inside the box, and the copy button drops under it when the column is narrow.
    copyValue: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontFamily: fonts.mono, color: colors.text, overflowWrap: "anywhere" } as object,
    list: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.x3,
      minHeight: 52,
      paddingVertical: space.x3,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    rowName: {
      fontFamily: fonts.body,
      fontSize: t.lede,
      fontWeight: "500",
      color: colors.text,
    },
    rowNote: { color: colors.muted, lineHeight: leading(12.5, 1.6) },
    rowAction: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    footRow: {
      marginTop: space.x5,
      gap: space.x3,
    },
    fullWidth: { alignSelf: "stretch" },
    footHint: { color: colors.muted, lineHeight: leading(12.5, 1.6) },
  });
