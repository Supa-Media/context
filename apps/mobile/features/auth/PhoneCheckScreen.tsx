import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useAction, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { FlowPage } from "../design/components/FlowPage";
import { TextLink } from "../design/components/TextLink";
import { PhoneNumberField } from "./PhoneNumberField";
import { Text } from "../design/components/Text";
import { leading, pointerType as t, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { useSwitchAccount } from "./useSwitchAccount";
import { CodeBoxes, OTP_LENGTH } from "./CodeBoxes";
import {
  JOINED_BODY,
  JOINED_TITLE,
  PHONE_CHECK_LATER,
  PHONE_CHECK_TITLE,
  PHONE_CHECK_WHY,
  PHONE_CHECK_WHY_SKIPPABLE,
  confirmError,
  sendError,
} from "./phoneCheck";

/**
 * The phone check (Dev2, 2026-10-09): one screen in front of the whole app
 * until this account has confirmed a phone with a texted code. Drawn by
 * `app/(app)/_layout.tsx` in place of every route, so there is no way round it
 * in the app; AI connections are not affected.
 *
 * Two steps, like sign-in: the number, then the code. Once the code is
 * confirmed the layout's subscription answers "not required" and the app
 * draws on its own; this screen does not navigate.
 *
 * A number another account already holds joins the two when this one owns
 * nothing ("joined", `lib/account/phoneJoin.ts`): this account closes into
 * that one, so the screen says so and the person signs in again to land there.
 *
 * "Skip for now" (board S1, Dev2 2026-10-29) shows when the server says this
 * account may skip (`canSkip`: everyone but a work-domain joiner). The skip is
 * saved on the account, so the layout's subscription answers "not required"
 * on every device and this screen is not drawn again.
 *
 * Drawn on the shared flow page, narrow: the title and a line under it, the
 * number boxed, one solid button, and the way out as quiet links.
 */
export function PhoneCheckScreen({ initialSentTo, canSkip = false }: { initialSentTo?: string; canSkip?: boolean } = {}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const sendCode = useAction(api.functions.phoneCheck.sendPhoneCode);
  const confirmCode = useAction(api.functions.phoneCheck.confirmPhoneCode);
  const skipCheck = useMutation(api.functions.phoneCheck.skipPhoneCheck);

  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(initialSentTo ?? null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await sendCode({ phone: sentTo ?? phone });
      setError(sendError(result.status));
      if (result.status === "sent" && result.phone !== undefined) {
        setSentTo(result.phone);
        setCode("");
      }
    } catch {
      setError(sendError("failed"));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (value = code) => {
    if (busy || sentTo === null || value.length !== OTP_LENGTH) return;
    setBusy(true);
    setError(null);
    try {
      const result = await confirmCode({ phone: sentTo, code: value });
      setError(confirmError(result.status));
      if (result.status === "joined") setJoined(true);
      else if (result.status !== "confirmed") setCode("");
    } catch {
      setError(confirmError("failed"));
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await skipCheck({});
    } catch {
      setError("That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const switchAccount = useSwitchAccount();
  const useAnotherAccount = () => switchAccount("/");

  const spinner = busy ? <ActivityIndicator color={colors.ink} size="small" /> : null;

  const title = joined ? JOINED_TITLE : sentTo === null ? PHONE_CHECK_TITLE : "Check your texts.";
  const lede = joined ? (
    JOINED_BODY
  ) : sentTo === null ? (
    canSkip ? PHONE_CHECK_WHY_SKIPPABLE : PHONE_CHECK_WHY
  ) : (
    <Text style={styles.lede}>
      We sent a code to <Text style={styles.strong}>{sentTo}</Text>.
    </Text>
  );

  return (
    <FlowPage
      title={title}
      lede={lede}
      width="narrow"
      testID="phone-check"
      links={
        joined ? undefined : (
          <>
            {sentTo === null ? null : (
              <TextLink
                label="Send a new code"
                tone="quiet"
                onPress={() => void send()}
                testID="phone-check-resend"
              />
            )}
            {sentTo === null && canSkip ? (
              <TextLink label="Skip for now" tone="quiet" onPress={() => void skip()} testID="phone-check-skip" />
            ) : null}
            {sentTo === null ? null : (
              <TextLink
                label="Use a different number"
                tone="quiet"
                onPress={() => {
                  setSentTo(null);
                  setCode("");
                  setError(null);
                }}
                testID="phone-check-change"
              />
            )}
            <TextLink
              label="Sign out"
              tone="quiet"
              onPress={useAnotherAccount}
              testID="phone-check-sign-out"
            />
          </>
        )
      }
    >
      {joined ? (
        <Button kind="primary" size="lg" label="Sign in again" onPress={useAnotherAccount} style={styles.full} testID="phone-check-sign-in" />
      ) : sentTo === null ? (
        <>
          <PhoneNumberField
            value={phone}
            onChangeText={setPhone}
            editable={!busy}
            onSubmitEditing={() => void send()}
            testID="phone-check-number"
          />
          <Button
            kind="primary"
            size="lg"
            label="Text me a code"
            disabled={busy || phone.trim() === ""}
            onPress={() => void send()}
            trailing={spinner}
            style={styles.full}
            testID="phone-check-send"
          />
          {canSkip ? <Text variant="foot" style={styles.later}>{PHONE_CHECK_LATER}</Text> : null}
        </>
      ) : (
        <>
          <View style={styles.codeRow}>
            <CodeBoxes
              value={code}
              editable={!busy}
              onChange={(value) => {
                setCode(value);
                if (value.length === OTP_LENGTH) void confirm(value);
              }}
              testID="phone-check-code"
            />
          </View>
          {/* The code goes on by itself at six digits; the button is only there once they are all in. */}
          {code.length === OTP_LENGTH ? (
            <Button
              kind="primary"
              size="lg"
              label="Continue →"
              disabled={busy}
              onPress={() => void confirm()}
              trailing={spinner}
              style={styles.full}
              testID="phone-check-confirm"
            />
          ) : busy ? (
            <View style={styles.codeRow}>{spinner}</View>
          ) : null}
        </>
      )}

      {error ? (
        <Text variant="error" role="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The body line FlowPage draws for a string lede, for the one lede that carries a number in bold.
    lede: {
      fontSize: t.body,
      lineHeight: leading(t.body, 1.55),
      color: colors.text2,
      textAlign: "center",
    },
    strong: { fontWeight: "600", color: colors.text },
    full: { alignSelf: "stretch" },
    // The code boxes sit centred in the column, with no label above them: the title already asks.
    codeRow: { alignItems: "center" },
    later: { alignSelf: "center", color: colors.muted, textAlign: "center", marginTop: space.x1 },
    error: { alignSelf: "stretch" },
  });
