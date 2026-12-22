import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Text } from "../design/components/Text";
import { space } from "../design/tokens";
import { useColors } from "../design/theme";
import { firstParam } from "../invite/invite";
import { PhoneSignInForm } from "../auth/PhoneSignInForm";
import { usePhoneSignIn } from "../auth/usePhoneSignIn";
import { landAfterSignIn } from "../auth/landing";
import { rememberFromTex } from "../auth/gmailFirst/fromTex";
import { afterSignIn, codeSentTo, toOrdinarySignIn, type OpenAnswer } from "./signInLink";

/**
 * `/signin/<token>`: the link Tex texts once the notes of somebody set up by
 * text are ready (`functions/textSignIn.ts`). Opening it texts a code to the
 * phone it was texted to, from Tex's line when that phone texts Tex, and this
 * page asks for it; the code, typed back, signs in and goes on to the link's
 * own destination. The link alone never signs anybody in, so a forwarded link
 * is no use to whoever it was forwarded to (Q14, Sayo and Billy, 2026-11-30;
 * built on Billy's conditions of 2026-12-01).
 *
 * The page holds the link, never the number: it shows the phone's last four
 * digits, and signs in and texts again by the link.
 *
 * Opening happens here, in the page, never on the request for it, so a link
 * preview that fetches the address without running the page spends nothing.
 * It opens as often as it is tapped for a day, asking for the code already
 * texted while that one is live. An expired link, or one no code could be texted for, falls back to the
 * ordinary sign-in on the way to the same place.
 */
export function SignInLinkScreen() {
  const colors = useColors();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = firstParam(params.token);
  const open = useAction(api.functions.textSignIn.open);
  const [answer, setAnswer] = useState<OpenAnswer | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Every one of these links leads to connecting a Gmail, which then goes back to Messages.
    rememberFromTex();
    void (async () => {
      let opened: OpenAnswer = { status: "spent" };
      try {
        opened = token === null ? opened : ((await open({ token })) as OpenAnswer);
      } catch {
        // Unreachable: the ordinary sign-in still works.
      }
      setAnswer(opened);
    })();
  }, [open, token]);

  if (answer === null) {
    return (
      <View style={[styles.ground, { backgroundColor: colors.ground }]} testID="signin-link-page">
        <ActivityIndicator color={colors.text2} size="small" />
        <Text variant="rowSub">Texting you a code…</Text>
      </View>
    );
  }
  if (answer.status !== "open" || token === null || codeSentTo(answer) === null) {
    return <Redirect href={toOrdinarySignIn(answer) as never} />;
  }
  return <LinkCode answer={answer} link={{ token, ending: answer.ending }} />;
}

/** The code half of the sign-in page, opened on the phone the code went to. */
function LinkCode({ answer, link }: { answer: OpenAnswer; link: { token: string; ending: string } }) {
  const colors = useColors();
  const router = useRouter();
  const ordinary = () => router.replace(toOrdinarySignIn(answer) as never);
  const flow = usePhoneSignIn({
    link,
    onSignedIn: () => landAfterSignIn(afterSignIn(answer), (href) => router.replace(href as never)),
    onUnavailable: ordinary,
  });
  return (
    <View style={[styles.ground, { backgroundColor: colors.ground }]} testID="signin-link-page">
      <View style={styles.form}>
        <PhoneSignInForm flow={flow} onUseEmail={ordinary} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  form: { width: "100%", maxWidth: 400, paddingHorizontal: space.x5 },
});
