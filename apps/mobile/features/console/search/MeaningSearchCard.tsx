import { useState } from "react";
import { FormError } from "../../design/components/Input";
import { Switch } from "../../design/components/Switch";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsRow } from "../settings/rows/SettingsRow";
import { useArming } from "../useArming";
import {
  MEANING_CARD_TITLE,
  MEANING_OFF_HINT,
  meaningProgress,
  meaningStateWord,
  meaningSwitchOn,
  type MeaningSearchStatus,
} from "./meaningSearch";

/**
 * Search by meaning, in a workspace's settings, under its storage.
 *
 * Turning on is one press, turning off arms first, because off deletes what took a backfill to build. Only an
 * owner gets the switch (`onSet` is absent otherwise); a member reads the
 * state alone. Its data comes from `useMeaningSearch`.
 */
export function MeaningSearchCardView({
  status,
  demo,
  onSet,
}: {
  status: MeaningSearchStatus | undefined;
  demo: boolean;
  onSet: ((on: boolean) => Promise<void>) | undefined;
}) {
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const run = (on: boolean) => {
    if (onSet === undefined) return;
    setWorking(true);
    setFailure(null);
    void onSet(on)
      .catch(() => setFailure("That did not go through. Check your connection and try again."))
      .finally(() => setWorking(false));
  };
  const off = useArming(() => run(false));

  if (status === undefined) return <SettingsRow icon="grid" title={MEANING_CARD_TITLE} value="Loading" />;

  const on = meaningSwitchOn(status.state);
  const armed = off.stage === "armed";
  const canPress = status.canChange && !demo && onSet !== undefined;
  const word = working ? (on ? "Turning off" : "Turning on") : (meaningProgress(status) ?? meaningStateWord(status.state));

  return (
    <>
      <SettingsRow
        icon="grid"
        title={MEANING_CARD_TITLE}
        // Plain on and off are the switch's to say; anything between is said in words.
        value={canPress && !working && (status.state === "on" || status.state === "off") ? null : word}
        testID="meaning-search-card"
        valueTestID="meaning-search-state"
        control={
          canPress ? (
            <Switch
              value={on}
              disabled={working}
              onValueChange={() => (on ? off.press() : run(true))}
              label={MEANING_CARD_TITLE}
              testID={on ? "meaning-search-disable" : "meaning-search-enable"}
            />
          ) : null
        }
      />
      {failure === null ? null : <FormError headline={failure} />}
      {armed ? (
        <RowDetail>
          <RowNote>{MEANING_OFF_HINT}</RowNote>
          <RowButtons>
            <RowButton label="Turn off" confirm accessibilityLabel="Confirm turning off search by meaning" onPress={off.press} testID="meaning-search-confirm" />
          </RowButtons>
        </RowDetail>
      ) : null}
    </>
  );
}
