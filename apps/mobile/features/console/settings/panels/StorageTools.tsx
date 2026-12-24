import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { FormError } from "../../../design/components/Input";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { useCopy } from "../../../design/useCopy";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import { useArming } from "../../useArming";
import {
  describeKeyExportFailure,
  type KeyExportAction,
  type KeyExportDocument,
  type KeyExportFailure,
} from "../../advanced/advanced";
import { pointerType as t } from "../../../design/tokens";
import { radii } from "../../../design/tokens/radii";

/**
 * The key export, beside the download: both are about the files themselves.
 *
 * `keyExport` is **absent**, the whole property, for anyone who is not the
 * owner, and in the demo; `exportEncryptionKeys` is owner-only on the backend,
 * so rendering the row for anybody else would offer a control whose only
 * possible outcome is a permission error.
 */
export function EncryptionKeysRow({ action }: { action?: KeyExportAction }) {
  return action === undefined ? null : <KeyExportRow action={action} />;
}

function KeyExportRow({ action }: { action: KeyExportAction }) {
  const styles = useThemedStyles(makeStyles);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<KeyExportFailure | null>(null);
  const [exported, setExported] = useState<KeyExportDocument | null>(null);
  const [empty, setEmpty] = useState(false);

  /**
   * Held during the export by `working`, which this sets synchronously — the
   * contract `useArming` documents for a synchronous `run`: fire, then settle
   * from whichever branch the promise takes.
   */
  const run = () => {
    setWorking(true);
    setFailure(null);
    setEmpty(false);
    void action
      .export()
      .then((result) => {
        if (result === null) {
          setEmpty(true);
        } else {
          setExported(result);
        }
      })
      .catch((error: unknown) => setFailure(describeKeyExportFailure(error)))
      .finally(() => setWorking(false));
  };

  /**
   * Two presses, and the second expires, the shape Disconnect uses. Exporting cannot be undone: the key is wherever the
   * owner puts it the moment it leaves this screen, so a mis-tap is exactly
   * the input `useArming` guards against.
   */
  const armed = useArming(run);

  const text = exported === null ? "" : JSON.stringify(exported, null, 2);
  const { label: copyLabel, copy } = useCopy(text, "Copy");

  return (
    <>
      <SettingsRow
        icon="key"
        title="Encryption keys"
        value={empty ? "None yet · nothing here was ever encrypted" : "Open every encrypted note"}
        control={
          <RowButton
            label={working ? "Exporting" : armed.stage === "armed" ? "Confirm" : "Export"}
            confirm={armed.stage === "armed"}
            tone={armed.stage === "armed" ? "danger" : undefined}
            disabled={working}
            accessibilityLabel={
              armed.stage === "armed" ? "Confirm showing this workspace's encryption keys" : "Export this workspace's encryption keys"
            }
            onPress={armed.press}
            testID="advanced-export-keys"
          />
        }
      />

      {armed.stage === "armed" ? (
        <RowDetail>
          <RowNote testID="advanced-export-warning">
            The keys are shown in the clear and open every encrypted note here, without Context. Have somewhere safe ready:
            this can&apos;t be undone.
          </RowNote>
        </RowDetail>
      ) : null}

      {failure !== null ? <FormError headline={failure.headline} next={failure.next} /> : null}

      {exported !== null ? (
        <RowDetail testID="advanced-export-document">
          <ScrollView style={styles.exportScroll} nestedScrollEnabled>
            <Text variant="mono" selectable style={styles.exportText}>
              {text}
            </Text>
          </ScrollView>
          <RowNote>
            {"Keep this offline and outside this workspace. "}
            <Text variant="mono" style={styles.exportText}>
              npx @supa-media/context-encryption-decryptor
            </Text>
            {" opens your notes with it."}
          </RowNote>
          <RowButtons>
            <RowButton label={copyLabel} accessibilityLabel="Copy the keys" onPress={copy} testID="advanced-export-copy" />
          </RowButtons>
        </RowDetail>
      ) : null}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    exportScroll: {
      maxHeight: 220,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      backgroundColor: colors.well,
      padding: 12,
    },
    exportText: { fontSize: t.meta },
  });
