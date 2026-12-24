import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SettingsIcon } from "../console/settings/rows/SettingsIcon";
import { useCompactSettings } from "../console/settings/rows/SettingsRow";
import { Button } from "../design/components/Button";
import { FocusRing } from "../design/components/FocusRing";
import { Text } from "../design/components/Text";
import { fonts, pointerType as t, radii, touchType } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { FlowPage } from "../flow/Flow";
import { canReload, reloadApp } from "./reload";
import { hasObservedUser, reportError, trackEvent } from "../observability/client";
import { useCanSendFeedback, useFeedbackSubmitter } from "../feedback/transport";
import { FeedbackDialog } from "../feedback/FeedbackDialog";
import { openReport, type OpenReport } from "../feedback/request";

/**
 * The one thing standing between a thrown render and a blank dark page.
 *
 * ## Why this has to exist
 *
 * Convex's `useQuery` **re-throws a failed query during render**
 * (`convex/react`'s `useQuery`: `if (result instanceof Error) throw result`).
 * Any transient failure — an auth blip while a token refreshes, a deploy
 * rolling the backend, a function that throws for a state nobody anticipated —
 * therefore unmounts whatever tree the query was in. With no boundary above it,
 * React unmounts the *whole* app: the user gets the dark ground and nothing
 * else, no message, no control, no way back except discovering for themselves
 * that reloading helps.
 *
 * The queries the console cannot do without no longer throw — they use
 * `useQueries` and treat an `Error` as a value, which is the actual fix (see
 * `features/console/useLiveConsoleData.ts`). **This is the backstop, not the
 * fix**, and it is what catches the next one: an unforeseen throw anywhere in
 * any screen becomes a page with words on it rather than a void.
 *
 * ## What it offers
 *
 * One button (Dev, 2026-12-22: "reload and try again? what"). On the web it is
 * "Reload", which starts the app over and so covers whatever a retry would. On
 * native, where there is no honest reload (see `./reload.ts`), it is "Try
 * again", which resets the boundary and re-renders the children. The boundary
 * never retries on its own, because one that resets itself against a persistent
 * throw is an infinite loop.
 *
 * The error's own message is never shown (Dev, 2026-12-22): a query's name and a
 * request id tell the reader nothing. `reportError` sends it to us instead, and
 * "Report this problem" attaches its id.
 */

interface Props {
  children: ReactNode;
  /** Reported so a host can log it. Called with whatever was thrown. */
  onError?: (error: unknown, info: ErrorInfo) => void;
}

interface State {
  error: Error | null;
  /** Sentry's id for the error, so a report written about it points at it. */
  eventId?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const eventId = reportError(error, {
      componentStack: info.componentStack,
      mechanism: "react.error_boundary",
    });
    if (eventId !== undefined) this.setState({ eventId });
    this.props.onError?.(error, info);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    return (
      <ErrorScreen
        eventId={this.state.eventId}
        onRetry={() => {
          trackEvent("error_boundary_retried");
          this.setState({ error: null, eventId: undefined });
        }}
      />
    );
  }
}

/**
 * Exported so the failure state can be rendered and looked at without arranging
 * for something to throw — the same reason `ConsentBody` is exported.
 */
export function ErrorScreen({
  eventId,
  onRetry,
}: {
  eventId?: string;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompactSettings();
  /*
    The quieter way out: tell us, with this error attached. This page replaces
    the whole app, so the report is drawn here rather than by the signed-in
    layout's host, which is gone — and offered only to somebody signed in, whom
    we can answer.
  */
  const [report, setReport] = useState<OpenReport | null>(null);
  useFeedbackSubmitter();
  const canReport = useCanSendFeedback() && hasObservedUser();

  const reload = () => {
    trackEvent("error_boundary_reloaded");
    reloadApp();
  };

  return (
    <View style={styles.fill} testID="error-boundary">
      <FlowPage title="This screen stopped working">
        <Text style={[styles.words, compact ? styles.wordsTouch : null]}>
          {canReload ? "Reload" : "Try again"} to carry on. Anything you just typed may not have saved.
        </Text>
        <View style={[styles.actions, compact ? styles.actionsTouch : null]}>
          <Button
            label={canReload ? "Reload" : "Try again"}
            kind="primary"
            size={compact ? "lg" : "md"}
            labelSize={compact ? t.body : t.ui}
            style={compact ? { alignSelf: "stretch" } : { minWidth: 132 }}
            onPress={canReload ? reload : onRetry}
            testID={canReload ? "error-reload" : "error-retry"}
          />
          {canReport ? <ReportLink onPress={() => setReport(openReport("error", eventId))} /> : null}
        </View>
      </FlowPage>
      {report === null ? null : <FeedbackDialog report={report} onClose={() => setReport(null)} />}
    </View>
  );
}

/** "Report this problem", with the bug drawn in the link's own blue. */
function ReportLink({ onPress }: { onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const compact = useCompactSettings();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      role="link"
      accessibilityLabel="Report this problem"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [styles.report, compact ? styles.reportTouch : null, pressed ? styles.pressed : null]}
      testID="error-report"
    >
      <SettingsIcon name="bug" color={colors.noteLink} />
      <Text style={[styles.reportText, compact ? styles.reportTextTouch : null, hovered || focused ? styles.reportLit : null]}>Report this problem</Text>
      <FocusRing visible={focused} radius={radii.sm} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: colors.ground },
    // Closer to the title than the page's own gap, as every such page's first line is.
    words: { marginTop: -8, fontFamily: fonts.body, fontSize: t.lede, lineHeight: 22, color: colors.muted },
    wordsTouch: { fontSize: touchType.lede, lineHeight: 25 },
    actions: { marginTop: 4, flexDirection: "row", alignItems: "center", gap: 20 },
    actionsTouch: { flexDirection: "column", alignItems: "stretch", gap: 12 },
    report: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36, outlineStyle: "none" } as never,
    reportTouch: { minHeight: 44, alignSelf: "center" },
    reportText: { fontFamily: fonts.body, fontSize: t.ui, lineHeight: 18, color: colors.noteLink },
    reportTextTouch: { fontSize: t.body, lineHeight: 22 },
    pressed: { opacity: 0.82 },
    reportLit: { textDecorationLine: "underline" },
  });
