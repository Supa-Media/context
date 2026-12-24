import { useState } from "react";
import { View } from "react-native";
import { FieldList } from "../../../design/components/Field";
import { FormError } from "../../../design/components/Input";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import type { ConsoleStorage, StorageActions } from "../../types";
import { useArming } from "../../useArming";
import { EncryptionRow } from "../../storage/EncryptionRow";
import { forcePathStyleToAddressing } from "../../storage/connect";
import { describeStorageFailure } from "../../storage/errors";
import { useReverify } from "../../storage/useReverify";
import type { ReverifyState } from "../../storage/reverify";
import { storageChecked, storageCompany, storageLine, storageName } from "./storageHealth";

/**
 * Settings › Storage: the rows about where this workspace's notes are kept.
 *
 * Whether it works first, then anything it cannot do, then the connection,
 * closed: the provider, the bucket, the endpoint and key, encryption, and the
 * two presses that change them. Those answer nothing somebody opening this
 * page is asking, so they are one press away. Every line is something that was
 * measured (#25); what nobody looked at is absent.
 *
 * Every control comes from `actions`, which is **absent** in the demo console
 * and for anybody who is not an owner: `reverifyStorage`, `bindStorage` and
 * `disconnectStorage` are owner-only, so drawing them for an editor would be
 * offering a button whose only outcome is a permission error.
 */
export function StorageRows({
  storage,
  actions,
  demo,
  onRebind,
}: {
  storage: ConsoleStorage;
  actions: StorageActions | undefined;
  demo: boolean;
  onRebind: () => void;
}) {
  // The third argument is which context is being verified. A probe's result
  // belongs to one workspace and must never be shown for another — see
  // `useReverify`.
  const reverify = useReverify(
    storage,
    actions ? actions.reverify : null,
    actions ? actions.workspaceId : null,
  );
  const [disconnecting, setDisconnecting] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const disconnect = useArming(() => {
    if (actions === undefined) return;
    setDisconnecting(true);
    void actions.disconnect().finally(() => setDisconnecting(false));
  });

  const addressing = forcePathStyleToAddressing(storage.forcePathStyle);
  const isManaged = storage.managed === true;

  /**
   * Only the fields this backend actually has.
   *
   * Built by pushing what is present rather than by listing every field and
   * letting the absent ones be `undefined`: an empty labelled well reads as a
   * field somebody failed to fill in rather than one that does not exist here.
   */
  const fields: Array<{ label: string; value: string }> = [
    {
      label: "Provider",
      value: isManaged ? "Context-managed storage" : storage.provider,
    },
  ];
  if (storage.bucket) fields.push({ label: "Bucket", value: storage.bucket });
  if (storage.endpoint) fields.push({ label: "Endpoint", value: storage.endpoint });
  if (storage.accessKey) fields.push({ label: "Access key", value: storage.accessKey });
  if (storage.rootPrefix) fields.push({ label: "Root prefix", value: storage.rootPrefix });
  // Shown only when somebody actually had to answer it at connect time.
  if (addressing !== null) {
    fields.push({
      label: "Addressing",
      value: addressing === "path" ? "bucket in the path" : "bucket in the hostname",
    });
  }

  const failure =
    storage.status === "error"
      ? describeStorageFailure(storage.errorCode, storage.lastError)
      : null;
  const checked = storageChecked(storage, Date.now());
  if (checked !== null) fields.push({ label: "Last checked", value: checked });
  const where = storageCompany(storage) ?? "your provider";
  const running = reverify.state.kind === "running";

  return (
    <>
      <SettingsRow
        icon="drive"
        title={storageName(storage)}
        value={running ? "Checking" : storageLine(storage, failure !== null)}
        testID="storage-capabilities"
        valueTestID="storage-verdict"
        control={
          /*
            Available in every status, `connected` included, which is exactly
            when someone checks: a credential revoked at the provider still
            reads `connected` here until something asks.
          */
          actions === undefined ? null : (
            <RowButton
              label="Check"
              accessibilityLabel="Check this storage again"
              disabled={reverify.start === null || running}
              onPress={() => reverify.start?.()}
              testID="storage-reverify"
            />
          )
        }
      />
      {/*
        A binding in `error` is the state this page exists to get someone out
        of, so it gets the failure, the fix, and the provider's own words.
      */}
      {failure ? <FormError headline={failure.headline} next={joinSentences(failure.next, failure.detail)} /> : null}
      <ReverifyStatus state={reverify.state} />

      {storage.conditionalWrite || !storage.connected ? null : (
        <SettingsRow icon="people" title="Two saves at once" value="Can overwrite each other here" />
      )}
      {/* Kept is the good case and says nothing; nobody having looked says nothing either. */}
      {storage.versioningOn !== false ? null : (
        <>
          <SettingsRow
            icon="clock"
            title="Older versions"
            value={`Not kept · turn on at ${where}`}
            control={
              <RowButton
                label={showVersions ? "Close" : "How"}
                expanded={showVersions}
                accessibilityLabel={showVersions ? "Close how to keep older versions" : "How to keep older versions"}
                onPress={() => setShowVersions((open) => !open)}
                testID="storage-versions-how"
              />
            }
          />
          {showVersions ? (
            <RowDetail>
              <RowNote>
                {`Open this bucket at ${where} and turn on versioning. After that, a file that is changed or deleted by mistake can be brought back there.`}
              </RowNote>
            </RowDetail>
          ) : null}
        </>
      )}

      <SettingsRow
        icon="link"
        title="Connection"
        value={isManaged ? "Run by Context" : "Bucket, key and endpoint"}
        control={
          <RowButton
            label={showDetails ? "Close" : "View"}
            expanded={showDetails}
            accessibilityLabel={showDetails ? "Close the connection details" : "View the connection details"}
            onPress={() => setShowDetails((open) => !open)}
            testID="storage-details-toggle"
          />
        }
      />

      {showDetails ? (
        <RowDetail testID="storage-binding">
          <FieldList fields={fields} testIDPrefix="storage-field" />
          <EncryptionRow storage={storage} />

          {/*
            Two presses, and the second expires. What it does is delete the
            binding, and the encrypted secret goes with it: reconnecting
            needs a value R2 or S3 shows exactly once, at creation.
          */}
          {!isManaged && disconnect.stage === "armed" ? (
            <RowNote>
              Your bucket and every file in it stay as they are. Context forgets how to reach them, and to connect again you
              will need the secret your provider showed you when you made the key.
            </RowNote>
          ) : null}
          {isManaged || actions === undefined ? null : (
            <RowButtons stack>
              <RowButton
                label="Rotate key"
                accessibilityLabel="Paste a new access key and secret"
                disabled={disconnecting}
                onPress={onRebind}
                testID="storage-rebind"
              />
              <RowButton
                label={disconnecting ? "Disconnecting" : disconnect.stage === "armed" ? "Confirm" : "Disconnect"}
                accessibilityLabel={disconnect.stage === "armed" ? "Confirm disconnecting this storage" : "Disconnect this storage"}
                tone="danger"
                confirm={disconnect.stage === "armed"}
                disabled={disconnecting}
                onPress={disconnect.press}
                testID="storage-disconnect"
              />
            </RowButtons>
          )}
          {!demo && actions === undefined ? <RowNote>Only an owner can check, rotate or disconnect it.</RowNote> : null}
        </RowDetail>
      ) : null}
    </>
  );
}

/** What came back from Check. While it runs, the row itself says so. */
function ReverifyStatus({ state }: { state: ReverifyState }) {
  switch (state.kind) {
    case "idle":
    case "running":
      return null;
    case "ok":
    case "timeout":
      return (
        <View role="status">
          <RowDetail testID="storage-reverify-answer">
            <RowNote>{state.message}</RowNote>
          </RowDetail>
        </View>
      );
    case "failed":
      return (
        <FormError
          headline={state.failure.headline}
          next={joinSentences(state.failure.next, state.failure.detail)}
        />
      );
  }
}

/** "What to do" then "what the provider said", skipping whichever is missing. */
function joinSentences(...parts: Array<string | undefined>): string | undefined {
  const kept = parts.filter((part): part is string => part !== undefined && part.length > 0);
  return kept.length === 0 ? undefined : kept.join(" ");
}
