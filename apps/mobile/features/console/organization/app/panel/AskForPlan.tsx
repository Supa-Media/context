import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { UndoLine } from "../../../../design/components/UndoLine";
import { space } from "../../../../design/tokens";
import { seatIn, type OrgArea, type OrgMetric } from "../model";
import { useOrg } from "../orgUi";
import { standingOf, waitedWords, type Reading } from "../readingWords";
import { planAsked } from "./panelWords";

/** When each metric's holder was last asked from this window, so shutting the panel and opening it again never asks twice by accident. */
const asked = new Map<string, number>();
const JUST_NOW = 60_000;

/** Whoever can be asked about a metric that is off target: the holder of its area's position, when that is somebody else mail can reach. */
export function useAskable(area: OrgArea, metric: OrgMetric, reading: Reading): { seat: string; name: string } | null {
  const ui = useOrg();
  const seat = seatIn(ui.model, area.seat);
  // A position that is not published yet has no mail to send to, and one given to somebody new is still the last holder's.
  const known = seatIn(ui.base, area.seat);
  if (ui.mail === undefined || seat === null || seat.holder === null || seat.holder.id === ui.me || known === null || known.holder?.id !== seat.holder.id) return null;
  return standingOf(reading) === "off" ? { seat: seat.id, name: seat.holder.name } : null;
}

/** "Ask Ledger for a plan": one plain message to the position, sent once. What happened is said where it was pressed. */
export function AskForPlan({ metric, reading, to }: { metric: OrgMetric; reading: Reading; to: { seat: string; name: string } }) {
  const ui = useOrg();
  const key = `${ui.workspace.id}:${metric.id}`;
  const [at, setAt] = useState(() => asked.get(key) ?? null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const ask = async () => {
    if (busy.current || ui.mail === undefined) return;
    busy.current = true;
    setSending(true);
    setFailed(null);
    const wrong = await ui.mail(to.seat, planAsked(metric, reading)).catch(() => "It couldn’t be sent. Check your connection and try again.");
    busy.current = false;
    setSending(false);
    if (wrong !== null) return setFailed(wrong);
    asked.set(key, Date.now());
    setAt(Date.now());
  };
  if (at !== null) {
    const since = Date.now() - at;
    return <UndoLine message={`Asked ${to.name} ${since < JUST_NOW ? "just now" : `${waitedWords(at, Date.now())} ago`}`} testID="org-asked" />;
  }
  return (
    <View style={styles.ask}>
      <Button kind="quiet" size={ui.compact ? "lg" : "md"} label={sending ? "Asking…" : `Ask ${to.name} for a plan`} disabled={sending} onPress={() => void ask()} testID="org-ask" />
      {failed === null ? null : <Text variant="error" role="alert" testID="org-ask-failed">{failed}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({ ask: { gap: space.x1, maxWidth: "100%" } });
