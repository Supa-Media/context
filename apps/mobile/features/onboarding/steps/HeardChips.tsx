import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { StyleSheet } from "react-native";
import { space } from "../../design/tokens";
import { SelectField } from "../../design/components/SelectField";
import { firstTouch } from "../../auth/firstTouch";
import { useSignupChannel } from "../../auth/useSignupChannel";

/**
 * "How did you hear about us?" on the username page, above Continue (Dev2, 2026-11-28; the field, 2026-12-30).
 * Optional: an answer is recorded as the account's sign-up channel (`signupChannels.heard`) as it is picked, and can
 * be changed or taken back; skipping it changes nothing.
 *
 * The file keeps its first name, from when the answers were chips: `scripts/sdk-legacy.json` lists it by path.
 *
 * Shown only when nothing said where the person came from: this browser saw no
 * referrer, utm or ref, and the server has no channel but `direct` for the
 * account (`signupChannels.heardAsk`).
 */
export const HEARD_CHOICES = [
  { value: "search", label: "Search" },
  { value: "ai", label: "ChatGPT or another AI" },
  { value: "x", label: "X" },
  { value: "friend", label: "A friend or invite" },
  { value: "other", label: "Other" },
] as const;

export type Answer = (typeof HEARD_CHOICES)[number]["value"];

/** Whether this browser's first touch said anything about where it came from. */
export function touchSaidWhere(): boolean {
  const touch = firstTouch();
  return touch !== undefined && (touch.referrer !== undefined || touch.source !== undefined || touch.medium !== undefined || touch.ref !== undefined);
}

export function HeardField() {
  // The first run comes before the signed-in layout, so the touch is sent from here too (once per device).
  useSignupChannel();
  const ask = useQuery(api.functions.signupChannels.heardAsk, {});
  const answer = useMutation(api.functions.signupChannels.heard);
  if (touchSaidWhere() || ask === undefined || !ask.ask) return null;
  return <HeardFieldView answered={ask.answered ?? null} onAnswer={(choice) => answer({ answer: choice })} />;
}

/** The field itself, given the answer already on the account; the fixture draws it with no server behind it. */
export function HeardFieldView({ answered, onAnswer }: { answered: Answer | null; onAnswer: (answer: Answer | null) => Promise<unknown> }) {
  // The last tap here, `null` once a pick is taken back; `undefined` leaves it to the answer on the account.
  const [picked, setPicked] = useState<Answer | null | undefined>(undefined);
  const chosen = picked === undefined ? answered : picked;
  const taps = useRef(0);

  const choose = (next: Answer | null) => {
    const tap = ++taps.current;
    setPicked(next);
    // Refused: show what the account holds, unless a later tap has already said something else.
    void onAnswer(next).catch(() => {
      if (tap === taps.current) setPicked(undefined);
    });
  };

  return (
    <SelectField
      label="How did you hear about us?"
      optional
      options={HEARD_CHOICES}
      value={chosen}
      onChange={choose}
      style={styles.field}
      testID="welcome-heard"
    />
  );
}

// The gap above is the field's own, so a page that does not ask keeps no hole.
const styles = StyleSheet.create({ field: { marginTop: space.x6 } });
