import { useEffect, useState } from "react";
import { Text } from "../design/components/Text";
import { RowButton, SettingsRow } from "../console/settings/rows/SettingsRow";
import { FlowButton, FlowField, FlowGroup, FlowPage } from "../flow/Flow";
import { OTP_LENGTH, codeDigits } from "./CodeBoxes";

/** How long the row goes on saying "just now". */
const SENT_NOTE_MS = 60_000;

/**
 * "Enter the code": where it went, the box, Check it. The one page every
 * texted or mailed code at sign-up is typed on. Six digits check themselves,
 * as they do at sign-in; the button is for somebody who came back to it.
 */
export function CodeStep({
  way,
  sentTo,
  sentAt,
  code,
  onCode,
  onCheck,
  onResend,
  onBack,
  busy,
  error,
  testID,
}: {
  way: "phone" | "email";
  sentTo: string;
  /** When the last code went. It changes only when one did, so a refused resend never reads "just now". */
  sentAt: number;
  /** Digits only. */
  code: string;
  onCode: (digits: string) => void;
  onCheck: (digits: string) => void;
  onResend: () => void;
  /** Back to the number or the address, to use a different one. */
  onBack: () => void;
  busy: boolean;
  error: string | null;
  testID: string;
}) {
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), SENT_NOTE_MS);
    return () => clearTimeout(timer);
  }, [sentAt]);
  const sent = way === "phone" ? "Texted" : "Emailed";

  return (
    <FlowPage
      title="Enter the code"
      testID={`${testID}-page`}
      bar={{
        back: { label: "Back", onPress: onBack, testID: `${testID}-change` },
      }}
      foot={
        <FlowButton
          kind="primary"
          label={busy ? "Checking…" : "Check it"}
          disabled={busy || code.length !== OTP_LENGTH}
          onPress={() => onCheck(code)}
          testID={`${testID}-check`}
        />
      }
    >
      <FlowGroup>
        <SettingsRow
          icon={way === "phone" ? "phone" : "mail"}
          title={sentTo}
          value={fresh ? `${sent} just now` : sent}
          control={
            <RowButton
              label="Resend"
              accessibilityLabel="Send a new code"
              disabled={busy}
              onPress={onResend}
              testID={`${testID}-resend`}
            />
          }
        />
        <FlowField
          label="Code"
          value={spaced(code)}
          onChangeText={(raw) => {
            const digits = codeDigits(raw);
            onCode(digits);
            if (digits.length === OTP_LENGTH && digits !== code && !busy) onCheck(digits);
          }}
          editable={!busy}
          keyboardType="number-pad"
          inputMode="numeric"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          autoFocus
          accessibilityLabel="Six-digit code"
          onSubmitEditing={() => {
            if (code.length === OTP_LENGTH && !busy) onCheck(code);
          }}
          testID={`${testID}-code`}
        />
        {error ? (
          <Text variant="error" role="alert">
            {error}
          </Text>
        ) : null}
      </FlowGroup>
    </FlowPage>
  );
}

/** "402 118": two threes read and check more easily than six. */
function spaced(code: string): string {
  return code.length > OTP_LENGTH / 2 ? `${code.slice(0, OTP_LENGTH / 2)} ${code.slice(OTP_LENGTH / 2)}` : code;
}
