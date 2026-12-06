import { useState } from "react";
import { Dialog, DialogActions } from "../../design/components/Dialog";
import { StyleSheet, View } from "react-native";
import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { TextField } from "../../design/components/Input";
import { fonts } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { MINIMUM_PASSPHRASE_LENGTH } from "./passphraseOps";

/**
 * The two things somebody does with a passphrase they already have, once a
 * note is already locked: change it, or take it off entirely.
 *
 * Both ask for the **current** passphrase — never the session's key, even for
 * a note this session has unlocked — for the reason `passphraseOps.ts`'s
 * `changePassphrase` and `removePassphrase` both state: somebody who walked
 * away from an unlocked device should not be able to weaken or remove a lock
 * without proving they still know it. A change also asks for the new one
 * twice, for the same reason `LockNoteDialog` does — a typo here is not a
 * typo somebody can reset.
 *
 * One component for both rather than two, because the shape is identical down
 * to the field count; what differs is which fields there are and what the
 * button says.
 */
export function PassphraseActionDialog({
  path,
  mode,
  onConfirm,
  onClose,
  busy = false,
  error,
}: {
  path: string;
  mode: "change" | "remove";
  /** `change`: `(current, next)`. `remove`: `(current)`, `next` unused. */
  onConfirm: (current: string, next: string) => void;
  onClose: () => void;
  busy?: boolean;
  error?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");

  const ready =
    !busy &&
    current.length > 0 &&
    (mode === "remove" ||
      (next.length >= MINIMUM_PASSPHRASE_LENGTH && next === again));

  const title = mode === "change" ? "Change this note's passphrase" : "Remove this note's passphrase";
  const confirmLabel = mode === "change" ? "Change passphrase" : "Remove encryption";

  return (
    <Dialog title={title} onClose={onClose}>
      <Text variant="hint" style={styles.path}>
        {path}
      </Text>

      {mode === "remove" ? (
        <Text variant="hint" style={styles.point}>
          This writes the note back as plain Markdown — readable by your storage
          provider, searchable again, and open to every client connected to this
          context. That is the point of removing it, so it is said here rather than
          only in the button's name.
        </Text>
      ) : null}

      <View style={styles.body}>
        <TextField
          label="Current passphrase"
          labelHidden
          size="md"
          style={styles.input}
          value={current}
          onChangeText={setCurrent}
          placeholder="Current passphrase"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="none"
          accessibilityLabel="Current passphrase"
        />
        {mode === "change" ? (
          <>
            <TextField
              label="New passphrase"
              labelHidden
              size="md"
              style={styles.input}
              value={next}
              onChangeText={setNext}
              placeholder="New passphrase"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              textContentType="none"
              accessibilityLabel="New passphrase"
            />
            <TextField
              label="New passphrase again"
              labelHidden
              size="md"
              style={styles.input}
              value={again}
              onChangeText={setAgain}
              placeholder="New passphrase again"
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              textContentType="none"
              accessibilityLabel="New passphrase again"
            />
            {next.length > 0 && next.length < MINIMUM_PASSPHRASE_LENGTH ? (
              <Text variant="hint" style={styles.problem}>
                {`At least ${MINIMUM_PASSPHRASE_LENGTH} characters.`}
              </Text>
            ) : null}
            {again.length > 0 && again !== next ? (
              <Text variant="hint" style={styles.problem}>
                Those two do not match.
              </Text>
            ) : null}
          </>
        ) : null}

        {error ? (
          <Text variant="hint" style={styles.problem} testID="passphrase-action-error">
            {error}
          </Text>
        ) : null}

        <DialogActions>
          <Button label="Cancel" variant="dialog" onPress={onClose} />
          <Button
            label={busy ? "Working…" : confirmLabel}
            variant={mode === "remove" ? "dialogDanger" : "dialogPrimary"}
            onPress={() => onConfirm(current, next)}
            disabled={!ready}
          />
        </DialogActions>
      </View>
    </Dialog>
  );
}

function makeStyles(colors: Colors) {
  return StyleSheet.create({
    path: { fontFamily: fonts.mono },
    point: { marginTop: 10 },
    body: { marginTop: 14, gap: 10 },
    problem: { color: colors.warnText },
    input: { fontFamily: fonts.mono },
  });
}
