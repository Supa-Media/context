import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { CopyField } from "../../design/components/CopyField";
import { TextField } from "../../design/components/Input";
import { Switch } from "../../design/components/Switch";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";
import { space } from "../../design/tokens";
import { SYSTEM_INSTALL_COMMAND } from "../../install/installGuide";
import type { Pairing } from "../../tex/page/texMachineTypes";
import type { ThisMac } from "../../tex/page/useThisMac";
import { VaultBackRow, VaultSectionLabel } from "../vault/VaultBackRow";
import type { ComputersActions } from "./computersActions";
import { addWhereLine, pairingCodeOf, pairingLine } from "./computersFormat";

/**
 * Add a computer, in the list's place with one row back. Two ways in:
 *
 * - **A Mac with the Context app**: nothing to install, for Tex's jobs. Inside
 *   the Mac app the real switch is here ("Let Tex use this Mac"); anywhere else,
 *   where to find it. For bots it is the command below instead of the switch, as
 *   with both the Mac would be listed twice.
 * - **A server, or any other computer**: one command to copy, then the short
 *   code it prints. The app cannot find a waiting code by itself, so the person
 *   types it, and it is looked up once, when they press the button: every look
 *   spends one of their limited attempts, so never while typing. The computer's
 *   name and system are shown before anything is approved, because a computer
 *   is never trusted for having asked.
 */
export function ComputersAdd({
  actions,
  thisMac,
  sharedName,
  onBack,
  onDone,
}: {
  actions: ComputersActions;
  thisMac: ThisMac | null;
  /** The shared workspace it is added to; absent on the person's own. */
  sharedName?: string;
  onBack: () => void;
  /** Answered: back to the list. `added` names a computer let in, which the list words once it has read; else `line` is said. */
  onDone: (done: { added?: string; line: string }) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<Pairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async () => {
    if (busy) return;
    const code = pairingCodeOf(typed);
    if (code === null) {
      setError("A code looks like KQ7-4MP. Type the one that computer printed.");
      return;
    }
    setBusy(true);
    setError(null);
    const pairing = await actions.findPairing(code).catch(() => null);
    setBusy(false);
    if (pairing === null) setError("We couldn't find that code. Check it, or run the command again for a new one.");
    else setFound(pairing);
  };

  const answer = async (approve: boolean) => {
    if (found === null || busy) return;
    setBusy(true);
    setError(null);
    const result = await actions.act({ type: "machine.pair", code: found.code, approve }).catch(() => ({ ok: false }));
    setBusy(false);
    if (result.ok) onDone(approve ? { added: found.name, line: `Added ${found.name}.` } : { line: `Declined ${found.name}.` });
    else setError("That didn't go through. The code may have run out. Run the command again for a new one.");
  };

  return (
    <View style={styles.frame} testID="computers-add-view">
      <VaultBackRow title="Add a computer" onBack={onBack} backLabel="Back to all computers" testID="computers-add-back" />
      {found !== null ? (
        <View style={styles.section} testID="computers-add-found">
          <VaultSectionLabel>Is this your computer?</VaultSectionLabel>
          <Text variant="eyebrow" testID="computers-add-name">
            {found.name}
          </Text>
          <Text variant="rowSub" testID="computers-add-facts">
            {pairingLine(found)}
          </Text>
          {sharedName !== undefined ? (
            <Text variant="rowSub" testID="computers-add-where">
              {addWhereLine(sharedName)}
            </Text>
          ) : null}
          <Text variant="rowSub">If you did not run the command there, decline it.</Text>
          {error !== null ? (
            <Text variant="error" testID="computers-add-error">
              {error}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button kind="primary" size="md" label="Approve" disabled={busy} testID="computers-add-approve" onPress={() => void answer(true)} />
            <Button kind="quiet" size="md" label="Decline" disabled={busy} testID="computers-add-decline" onPress={() => void answer(false)} />
          </View>
        </View>
      ) : (
        <>
          {/* The Mac app always adds itself to the personal workspace. */}
          {sharedName === undefined ? (
            <View style={styles.section} testID="computers-add-mac">
              <VaultSectionLabel>A Mac with the Context app</VaultSectionLabel>
              {thisMac !== null ? (
                <View style={styles.switchRow}>
                  <Text variant="rowTitle" style={styles.flex}>
                    Let Tex use this Mac
                  </Text>
                  <Switch value={thisMac.status.enabled} onValueChange={thisMac.setEnabled} label="Let Tex use this Mac" testID="computers-add-this-mac" />
                </View>
              ) : null}
              {/* Why the switch did nothing, where it was pressed, in place of what it would have done. */}
              {thisMac !== null && thisMac.status.enabled && thisMac.status.message ? (
                <Text variant="rowSub" testID="computers-add-this-mac-line">
                  {thisMac.status.message}
                </Text>
              ) : (
                <Text variant="rowSub" testID="computers-add-mac-how">
                  {thisMac !== null
                    ? "For Tex's jobs only. It shows here at once, with no code. To let bots use this Mac too, turn this off and run the command below instead. It runs Tex's jobs as well."
                    : "For Tex's jobs only: on that Mac, open Settings, then Tex, and turn on Let Tex use this Mac. To let bots use it too, turn that off and run the command below instead. It runs Tex's jobs as well."}
                </Text>
              )}
            </View>
          ) : null}
          <View style={styles.section} testID="computers-add-other">
            <VaultSectionLabel>A server, or any other computer</VaultSectionLabel>
            <Text variant="rowSub">Run this in Terminal on that computer. It asks for the administrator password once, to keep its key to Context away from bots. Then it prints a short code.</Text>
            {/* The whole command, wrapped, never cut: a person reads what they are about to run. */}
            <CopyField wrap value={SYSTEM_INSTALL_COMMAND} label="Copy the command" testID="computers-add-command" />
            <TextField
              label="The code it prints"
              value={typed}
              onChangeText={(next) => {
                setTyped(next);
                setError(null);
              }}
              onSubmitEditing={() => void check()}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="KQ7-4MP"
              {...(error !== null ? { error } : {})}
              containerStyle={styles.field}
              testID="computers-add-code"
            />
            <View style={styles.actions}>
              <Button kind="primary" size="md" label="Check code" disabled={busy || typed.trim() === ""} testID="computers-add-check" onPress={() => void check()} />
            </View>
          </View>
        </>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    frame: { gap: 0 },
    // A group: a hairline above it and a sentence-case label, as the Vault's detail draws its own.
    section: { gap: space.x2, marginTop: space.x4, paddingTop: space.x3, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
    switchRow: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    field: { marginTop: space.x1 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: space.x2, marginTop: space.x1 },
    flex: { flex: 1, minWidth: 0 },
  });
