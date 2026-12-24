import { useState } from "react";
import { View } from "react-native";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useThemedStyles } from "../../design/theme";
import { CodeBoxes } from "../CodeBoxes";
import { NameStep } from "./NameStep";
import { OneSignInFrame, makeOneSignInStyles } from "./OneSignInFrame";
import { OneSignInScreen } from "./OneSignInScreen";

/** A wrong code, as `useEmailSignIn` words it. */
const WRONG_CODE = "That code isn't right. Check the newest email.";

/**
 * `/e2e-fixture?screen=one-sign-in` (`&step=welcome|code|code-wrong|name`, `&from=tex`): the one sign-in's screens for
 * shots beside the sign-in sketch. Welcome is the real screen; the name step is the real step in the real frame;
 * the code step draws the real frame, boxes and links (its sign-in hooks need a live server to get there).
 */
export function OneSignInFixture({ step }: { step: string | undefined }) {
  if (step === "code" || step === "code-wrong") return <CodeStep wrong={step === "code-wrong"} />;
  if (step === "name") {
    return (
      <OneSignInFrame testID="login-page">
        <NameStep onDone={() => {}} />
      </OneSignInFrame>
    );
  }
  return <OneSignInScreen google={step !== "nogoogle"} />;
}

function CodeStep({ wrong }: { wrong: boolean }) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const [code, setCode] = useState("");
  return (
    <OneSignInFrame testID="login-page">
      <View testID="one-sign-in-code">
        <Text role="heading" aria-level={1} style={styles.title}>
          Check your email
        </Text>
        <Text variant="rowSub" style={styles.sub}>
          We sent a six-digit code to{" "}
          <Text variant="rowSub" style={styles.strong}>
            maya@example.com
          </Text>
          .
        </Text>
        <View style={[styles.first, styles.codeRow]}>
          <CodeBoxes onSheet value={code} editable invalid={wrong && code === ""} onChange={setCode} testID="login-code" />
        </View>
        {wrong && code === "" ? (
          <Text variant="error" role="alert" style={styles.error}>
            {WRONG_CODE}
          </Text>
        ) : null}
        <View style={styles.links}>
          <TextLink style={styles.plainLink} label="Send a new code" onPress={() => {}} testID="login-resend" />
          <TextLink style={styles.plainLink} label="Use a different email" onPress={() => {}} testID="login-change" />
        </View>
      </View>
    </OneSignInFrame>
  );
}
