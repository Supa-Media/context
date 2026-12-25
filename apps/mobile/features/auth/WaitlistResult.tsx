import { useState } from "react";
import { View } from "react-native";
import { Button } from "../design/components/Button";
import { TextField } from "../design/components/Input";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { space } from "../design/tokens";
import { useThemedStyles } from "../design/theme";
import { makeOneSignInStyles } from "./oneSignIn/OneSignInFrame";
import type { EmailSignIn } from "./useEmailSignIn";

/**
 * What the one email field turns into for somebody not let in yet: "you're on
 * the list", or "you're already on the list". Drawn in place of the field on
 * `/login` and in the homepage's `JoinCard`, never on another page.
 *
 * A new name gets one optional question, "what would you use it for?", which
 * helps staff pick who goes first. Skipping it changes nothing, and it is
 * asked once.
 */
export function WaitlistResult({ flow, card = false }: { flow: EmailSignIn; /** Inside the homepage's box, which reads from the left. */ card?: boolean }) {
  const shared = useThemedStyles(makeOneSignInStyles);
  const styles = card ? { ...shared, ...FROM_THE_LEFT(shared) } : shared;
  const [answer, setAnswer] = useState("");
  const email = flow.email.trim();
  const joined = flow.step === "joined";

  return (
    <View testID="waitlist-result">
      <Text role="heading" aria-level={card ? 2 : 1} style={styles.title}>
        {joined ? "You're on the list" : "You're already on the list"}
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        {joined ? "We'll email " : "Nothing else to do. We'll email "}
        <Text style={styles.strong}>{email}</Text> when it's your turn.
      </Text>
      {joined && !flow.described ? (
        <View style={styles.first}>
          <TextField
            label="What would you use it for?"
            optional
            value={answer}
            onChangeText={setAnswer}
            maxLength={280}
            placeholder="A few words is plenty"
            onSubmitEditing={() => void flow.sendUseFor(answer)}
            testID="waitlist-use-for"
          />
          <Button
            label="Send"
            size="lg"
            disabled={answer.trim().length === 0}
            onPress={() => void flow.sendUseFor(answer)}
            style={{ ...styles.block, marginTop: space.x3 }}
            testID="waitlist-use-for-send"
          />
        </View>
      ) : null}
      {joined && flow.described ? (
        <Text variant="foot" role="status" style={styles.status}>
          Thanks, that helps.
        </Text>
      ) : null}
      <View style={styles.links}>
        <TextLink label="Use a different email" onPress={flow.changeEmail} testID="waitlist-change-email" style={styles.plainLink} />
      </View>
    </View>
  );
}

const FROM_THE_LEFT = (shared: ReturnType<typeof makeOneSignInStyles>) => ({
  title: { ...shared.title, textAlign: "left" as const },
  sub: { ...shared.sub, textAlign: "left" as const },
  status: { ...shared.status, textAlign: "left" as const },
  links: { ...shared.links, justifyContent: "flex-start" as const },
});
