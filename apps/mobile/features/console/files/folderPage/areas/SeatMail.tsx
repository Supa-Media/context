import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { TextField } from "../../../../design/components/Input";
import { TextLink } from "../../../../design/components/TextLink";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { space } from "../../../../design/tokens";
import type { MailSeat, SeatMailSent } from "./botPanelOrg";

/**
 * Mail to a bot's seat, from its panel in the office: the line goes to the one conversation between the reader's seat
 * and that seat (`inbox/mail/direct/pos-A--pos-B.md`), so whoever holds the job now and next gets it, not only this
 * bot (Dev2, 2026-12-16: "position first").
 */
export function SeatMail({ seat, holder, send, open, quiet = false }: { seat: MailSeat; holder: string; send: (to: string, text: string) => Promise<SeatMailSent>; open: (path: string) => void; /** Its first setup step holds the view's one solid button. */ quiet?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<SeatMailSent | null>(null);
  const go = async () => {
    if (busy || text.trim() === "") return;
    setBusy(true);
    try {
      const answer = await send(seat.id, text.trim());
      setSaid(answer);
      if ("path" in answer) setText("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={styles.box} testID="bot-panel-seat-mail">
      <View style={styles.write}>
        <TextField
          label={`Mail the ${seat.title} seat`}
          labelHidden
          size="sm"
          containerStyle={styles.field}
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => void go()}
          accessibilityLabel={`Mail the ${seat.title} seat`}
          placeholder={`Mail the ${seat.title} seat…`}
          testID="bot-panel-seat-input"
        />
        <Button label={busy ? "Sending…" : "Send"} kind={quiet ? "quiet" : "primary"} size="sm" style={styles.send} disabled={busy} onPress={() => void go()} testID="bot-panel-seat-send" />
      </View>
      {said !== null && "path" in said ? (
        <View style={styles.sent}>
          <Text variant="treeMeta" style={styles.muted} testID="bot-panel-seat-sent">
            Sent to the seat.
          </Text>
          <TextLink label="Open it" onPress={() => open(said.path)} testID="bot-panel-seat-open" />
        </View>
      ) : said !== null ? (
        <Text variant="treeMeta" style={styles.problem} accessibilityRole="alert" testID="bot-panel-seat-problem">
          {said.error}
        </Text>
      ) : (
        <Text variant="treeMeta" style={styles.muted}>
          {`Goes to whoever holds ${seat.title}, now ${holder}, and stays with the job if it moves.`}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: { gap: space.x2 },
    write: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    field: { flex: 1, minWidth: 0 },
    send: { alignSelf: "center" },
    sent: { flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    muted: { color: colors.muted },
    problem: { color: colors.critText },
  });
