import { useMemo, useState } from "react";
import { View } from "react-native";
import { Busy } from "../../design/components/Busy";
import { useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../../design/components/Button";
import { TextField } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { useColors, useThemedStyles } from "../../design/theme";
import { EMPTY_QUERY_SPEC } from "../../console/querySpec";
import { describeCreateFailure, type CreateFailure } from "../../onboarding/errors";
import {
  nameFeedback,
  nameStatus,
  normalizedName,
  rejectionFeedback,
  shouldCheckAvailability,
  type NameAvailability,
} from "../../onboarding/name";
import { makeOneSignInStyles } from "./OneSignInFrame";

export const NAME_EMPTY = "Type the name you want.";

/** What was typed, without the `@` people put in front of a handle out of habit. */
export function handleTyped(raw: string): string {
  return raw.trim().replace(/^@+/, "");
}

/**
 * The sketch's "Pick your name" (Dev2, Dec 9: "The wording and placeholder should follow the sketch"; scope Steve,
 * 9:48 PM ET Dec 9): for an account with no personal workspace, the @handle, claimed here through the first run's
 * own check (`checkNameAvailable`, `nameStatus`) and `createWorkspace`, exactly as `/welcome` claims it. The first run
 * then finds the workspace and never asks for the handle again.
 */
export function NameStep({ onDone }: { onDone: () => void }) {
  const styles = useThemedStyles(makeOneSignInStyles);
  const colors = useColors();
  const createWorkspace = useMutation(api.functions.workspaces.createWorkspace);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [failure, setFailure] = useState<CreateFailure | null>(null);

  const handle = handleTyped(typed);
  const normalized = normalizedName(handle);
  const spec = useMemo<RequestForQueries>(
    () =>
      shouldCheckAvailability(handle)
        ? { availability: { query: api.functions.names.checkNameAvailable, args: { name: normalized } } }
        : EMPTY_QUERY_SPEC,
    [handle, normalized],
  );
  const answer = useQueries(spec).availability;
  const status = nameStatus(handle, answer === undefined || answer instanceof Error ? undefined : (answer as NameAvailability));
  const rejection = failure?.nameRejection;
  const feedback = rejection !== undefined ? rejectionFeedback(rejection, normalized) : nameFeedback(status);

  async function submit() {
    if (busy) return;
    if (status.kind === "empty") {
      setEmpty(true);
      return;
    }
    if (status.kind !== "available") return;
    setBusy(true);
    setFailure(null);
    try {
      await createWorkspace({ slug: status.normalized, displayName: status.normalized, kind: "personal" });
      onDone();
    } catch (error) {
      setFailure(describeCreateFailure(error));
      setBusy(false);
    }
  }

  const said = empty ? { tone: "crit" as const, message: NAME_EMPTY } : feedback;
  return (
    <View testID="one-sign-in-name">
      <Text role="heading" aria-level={1} style={styles.title}>
        Pick your name
      </Text>
      <Text variant="rowSub" style={styles.sub}>
        Your notes live under it. You can change it later.
      </Text>
      <View style={styles.first}>
        <TextField
          label="Your name"
          labelHidden
          placeholder="@yourname"
          size="lg"
          value={typed}
          onChangeText={(value) => {
            setTyped(value);
            setEmpty(false);
            setFailure(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          autoFocus
          editable={!busy}
          onSubmitEditing={() => void submit()}
          testID="one-sign-in-name-field"
        />
      </View>
      {said !== null ? (
        <Text
          variant={said.tone === "crit" ? "error" : "foot"}
          role={said.tone === "crit" ? "alert" : "status"}
          style={said.tone === "crit" ? styles.error : styles.status}
        >
          {said.message}
        </Text>
      ) : null}
      {failure !== null && rejection === undefined ? (
        <Text variant="error" role="alert" style={styles.error}>
          {failure.headline}
        </Text>
      ) : null}
      <View style={styles.gap}>
        <Button
          label="Continue"
          kind="primary"
          size="lg"
          disabled={busy}
          onPress={() => void submit()}
          trailing={busy ? <Busy color={colors.primaryDisabledLabel} /> : null}
          style={styles.block}
          testID="one-sign-in-name-submit"
        />
      </View>
    </View>
  );
}
