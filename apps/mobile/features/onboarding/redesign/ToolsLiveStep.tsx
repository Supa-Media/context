import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { FlowLabel } from "../../design/components/FlowPage";
import { StatusWords } from "../../design/components/StatusWords";
import { TextLink } from "../../design/components/TextLink";
import { Text } from "../../design/components/Text";
import { fonts, leading, space } from "../../design/tokens";
import { pointerType as t } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";

/**
 * A-11 — the live moment.
 *
 * The screen that closes the loop: the client you connected has read your
 * context, called `orient`, and written its first notes. Until it has, this
 * screen sits and waits — but visibly, with the tail of events from the audit
 * log so somebody who came back after making a cup of coffee sees what
 * happened rather than a spinner.
 */
export interface LiveEvent {
  id: string;
  when: string;
  client: string;
  /** What the agent did, as the activity log reports it: it read a note, or wrote one. */
  action: "read" | "wrote";
  target?: string;
}

export function ToolsLiveStep({
  state,
  events,
  onContinue,
}: {
  state: "waiting" | "connected";
  events: readonly LiveEvent[];
  onContinue: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const connected = state === "connected";

  return (
    <View>
      <View style={styles.hero}>
        <StatusWords tone={connected ? "ok" : "waiting"}>
          {connected ? "Live" : "Waiting for a first call"}
        </StatusWords>
        <Text style={styles.headline}>
          {connected
            ? "Your tools are talking to your context."
            : "Waiting for your first tool call."}
        </Text>
        <Text variant="rowSub" style={styles.body}>
          {connected
            ? "A tool you connected has reached your context. This screen is safe to leave — the console keeps showing what your tools read and write."
            : "This turns live the moment a tool you connected makes its first call. If it hasn't, paste the bootstrap prompt into it. The log below refreshes every half minute."}
        </Text>
      </View>

      <FlowLabel>Live event log</FlowLabel>
      <View style={styles.log}>
        {events.length === 0 ? (
          <View style={styles.empty}>
            <Text variant="foot" style={styles.emptyText}>
              Nothing yet. Paste the bootstrap prompt into your connected client
              and this fills in.
            </Text>
          </View>
        ) : (
          events.map((event) => <EventRow key={event.id} event={event} />)
        )}
      </View>

      <View style={styles.actions}>
        {connected ? (
          <Button
            label="Continue"
            kind="primary"
            size="lg"
            style={styles.fullWidth}
            onPress={onContinue}
            testID="welcome-live-continue"
          />
        ) : (
          <TextLink label="Skip for now" tone="quiet" onPress={onContinue} testID="welcome-live-continue" />
        )}
        {!connected && (
          <Text variant="foot" style={styles.hint}>
            You can leave this open on another tab.
          </Text>
        )}
      </View>
    </View>
  );
}

function EventRow({ event }: { event: LiveEvent }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.eventRow}>
      <Text style={styles.when}>{event.when}</Text>
      <Text style={styles.actionText}>
        <Text style={styles.client}>{event.client}</Text>
        <Text style={styles.dim}> {event.action} </Text>
        {event.target ? <Text style={styles.mono}>{event.target}</Text> : null}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    hero: {
      paddingVertical: space.x3,
      alignItems: "flex-start",
      gap: space.x3,
    },
    headline: {
      fontFamily: fonts.reading,
      fontSize: t.h3,
      lineHeight: leading(t.h3, 1.25),
      fontWeight: "600",
      color: colors.text,
    },
    body: { color: colors.text2, lineHeight: leading(12.5, 1.7) },
    log: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    empty: {
      paddingVertical: space.x4,
    },
    emptyText: { color: colors.muted, lineHeight: leading(12.5, 1.6) },
    eventRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: space.x3,
      paddingVertical: space.x2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    when: {
      fontFamily: fonts.mono,
      fontSize: t.label,
      color: colors.muted,
      minWidth: 56,
    },
    actionText: {
      fontFamily: fonts.body,
      fontSize: t.meta,
      color: colors.text,
      flex: 1,
      lineHeight: leading(12.5, 1.55),
    },
    client: { fontWeight: "600", color: colors.text },
    mono: { fontFamily: fonts.mono, color: colors.text2 },
    dim: { color: colors.muted },
    actions: {
      marginTop: space.x5,
      gap: space.x3,
    },
    fullWidth: { alignSelf: "stretch" },
    hint: { color: colors.muted, lineHeight: leading(12.5, 1.6) },
  });
