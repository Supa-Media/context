import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { FormError } from "../../design/components/Input";
import { space } from "../../design/tokens";
import { FlowButton, FlowField, FlowFoot, FlowNote } from "../../flow/Flow";
import { RowPick, SettingsGroup, SettingsRow } from "../settings/rows/SettingsRow";
import {
  STORAGE_TIMEOUT_FAILURE,
  describeThrownStorageError,
  type StorageFailure,
} from "./errors";
import { CONNECT_TIMEOUT_MS, raceTimeout } from "./timeout";
import {
  ADDRESSING_OPTIONS,
  PROVIDERS,
  addressingToForcePathStyle,
  emptyConnectForm,
  forcePathStyleToAddressing,
  hasErrors,
  needsAddressingChoice,
  providerSpec,
  validateConnectForm,
  withProvider,
  type ConnectErrors,
  type ConnectFormValues,
} from "./connect";

/**
 * Connect a bucket you own.
 *
 * This is the moment someone hands us a credential, so the line under the
 * secret says what happens to it — kept sealed, revocable at their provider
 * without asking us — and the form does not ask for anything it does not need.
 * It is drawn as settings rows and boxes, wherever it opens.
 *
 * The `forcePathStyle` question is the one deliberate piece of restraint here.
 * Some S3 endpoints genuinely cannot be disambiguated (the bucket name is the
 * endpoint's first host label) and the adapter refuses to guess, because
 * guessing wrong writes to the wrong bucket. But that is a handful of
 * configurations, and making everyone answer a question about URL addressing
 * styles to connect a bucket is a worse product for everybody else. So the
 * field appears only once the endpoint and bucket in the form actually make it
 * a question — see `needsAddressingChoice` — or once the backend says so with
 * `AMBIGUOUS_ADDRESSING`.
 */
export function ConnectForm({
  connect,
  lede,
  words,
  /** Prefilled when re-binding an existing binding rather than starting fresh. */
  initial,
  onCancel,
}: {
  connect: (values: ConnectFormValues) => Promise<{ status: string }>;
  lede?: string;
  /** The heading over the providers and the button, when this form starts a move rather than a connection. */
  words?: { title: string; submit: string; submitting: string };
  initial?: Partial<ConnectFormValues>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState<ConnectFormValues>({
    ...emptyConnectForm(),
    ...initial,
  });
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<StorageFailure | null>(null);

  const errors: ConnectErrors = validateConnectForm(values);
  const shown: ConnectErrors = touched ? errors : {};
  const spec = providerSpec(values.provider);

  // Either the form can already see the ambiguity, or the backend told us. The
  // second is the safety net for a rule that drifts; see `errors.ts`.
  const askAddressing = needsAddressingChoice(values) || failure?.needsAddressingChoice === true;
  const addressing = forcePathStyleToAddressing(values.forcePathStyle);
  const addressingMissing = askAddressing && addressing === null;

  const set = <K extends keyof ConnectFormValues>(key: K, value: ConnectFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  /** What every box here is: nobody's prose, and locked while a try is running. */
  const plain = { autoCapitalize: "none", autoCorrect: false, editable: !submitting } as const;

  /**
   * Connect the bucket — and give up waiting rather than locking the form.
   *
   * `submitting` is what makes every field `editable={false}` and what disables
   * Connect **and Cancel**. `bindStorage` is a Convex action doing real network
   * I/O against an endpoint we have never spoken to, and
   * `ConvexReactClient.action()` has no client-side timeout, so a hang left a
   * form nobody could type in, submit, or leave — with a freshly-pasted secret
   * sitting in it. Same trap as the note editor, same fix, same pattern as
   * `reverify.ts`. See `./timeout.ts`.
   */
  async function submit() {
    setTouched(true);
    if (hasErrors(errors) || addressingMissing) return;
    setFailure(null);
    setSubmitting(true);

    const settled = await raceTimeout(connect(values), {
      ms: CONNECT_TIMEOUT_MS,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: (handle) => clearTimeout(handle),
    });

    setSubmitting(false);
    if (settled.kind === "failed") setFailure(describeThrownStorageError(settled.error));
    else if (settled.kind === "timeout") setFailure(STORAGE_TIMEOUT_FAILURE);
  }

  return (
    <View style={styles.form}>
      {lede === undefined ? null : <FlowNote>{lede}</FlowNote>}

      <SettingsGroup title={words?.title ?? "Provider"} testID="connect-provider">
        {PROVIDERS.map((entry) => (
          <SettingsRow
            key={entry.value}
            icon="drive"
            title={entry.label}
            value={entry.detail}
            wrap
            chosen={entry.value === values.provider}
            control={
              <RowPick
                chosen={entry.value === values.provider}
                name={entry.label}
                disabled={submitting}
                onPress={() => setValues((current) => withProvider(current, entry.value))}
                testID={`connect-provider-${entry.value}`}
              />
            }
          />
        ))}
      </SettingsGroup>

      <SettingsGroup title="The bucket">
        <FlowField
          {...plain}
          label="Endpoint"
          value={values.endpoint}
          onChangeText={(text) => set("endpoint", text)}
          placeholder={spec.endpointPlaceholder}
          inputMode="url"
          error={shown.endpoint}
          hint="Its S3 API URL, not the dashboard's"
          testID="connect-endpoint"
        />
        <FlowField
          {...plain}
          label="Region"
          value={values.region}
          onChangeText={(text) => set("region", text)}
          error={shown.region}
          hint={spec.regionHint}
          testID="connect-region"
        />
        <FlowField
          {...plain}
          label="Bucket"
          value={values.bucket}
          onChangeText={(text) => set("bucket", text)}
          placeholder="my-context"
          error={shown.bucket}
          testID="connect-bucket"
        />
        <FlowField
          {...plain}
          label="Folder"
          optional
          value={values.rootPrefix}
          onChangeText={(text) => set("rootPrefix", text)}
          placeholder="context/"
          error={shown.rootPrefix}
          hint="Only if your notes sit in a folder inside the bucket"
          testID="connect-root-prefix"
        />
      </SettingsGroup>

      {askAddressing ? (
        <View style={styles.asked}>
          <SettingsGroup title="Where is the bucket's name?" testID="connect-addressing">
            {ADDRESSING_OPTIONS.map((option) => (
              <SettingsRow
                key={option.value}
                icon="link"
                title={option.label}
                value={option.detail}
                wrap
                chosen={option.value === addressing}
                control={
                  <RowPick
                    chosen={option.value === addressing}
                    name={option.label}
                    disabled={submitting}
                    onPress={() => set("forcePathStyle", addressingToForcePathStyle(option.value))}
                    testID={`connect-addressing-${option.value}`}
                  />
                }
              />
            ))}
          </SettingsGroup>
          <FlowNote tone={touched && addressingMissing ? "warn" : "quiet"}>
            {touched && addressingMissing
              ? "Pick one before connecting."
              : "The address starts with the bucket's own name, so we can't tell. The wrong one writes to another bucket."}
          </FlowNote>
        </View>
      ) : null}

      <SettingsGroup title="Its key">
        <FlowField
          {...plain}
          label="Access key ID"
          value={values.accessKeyId}
          onChangeText={(text) => set("accessKeyId", text)}
          autoComplete="off"
          error={shown.accessKeyId}
          testID="connect-access-key"
        />
        <FlowField
          {...plain}
          label="Secret access key"
          value={values.secretAccessKey}
          onChangeText={(text) => set("secretAccessKey", text)}
          secureTextEntry
          autoComplete="off"
          error={shown.secretAccessKey}
          hint="Kept sealed. Revoke it at your provider at any time"
          testID="connect-secret"
        />
      </SettingsGroup>

      {failure ? <FormError headline={failure.headline} next={[failure.next, failure.detail].filter(Boolean).join(" ")} /> : null}
      {submitting ? <FlowNote>Checking that we can list and write to your bucket…</FlowNote> : null}

      <FlowFoot>
        {onCancel ? <FlowButton label="Cancel" disabled={submitting} onPress={onCancel} testID="connect-cancel" /> : null}
        <FlowButton
          kind="primary"
          label={submitting ? (words?.submitting ?? "Connecting…") : (words?.submit ?? "Connect")}
          disabled={submitting}
          onPress={() => void submit()}
          testID="connect-submit"
        />
      </FlowFoot>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 28 },
  asked: { gap: space.x2 },
});
