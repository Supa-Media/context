/**
 * An agent's proposal on a Projects List row (`agentProposals.ts`): "Hermes proposes rank 3", then Approve and
 * Decline, on a line of its own under the row's name so the columns keep their place, drawn as the row's
 * "Lint Bot changed rank · Undo" is (meta words, then the actions as links). Somebody who may
 * only read sees the words and no links. Decline asks for an optional reason in the one Dialog, with the shared
 * TextField; the agent is told by mail on the note.
 */

import { useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { densityFor } from "../../../../app/frame";
import { changeWords, proposalWords, type AgentProposal } from "./agentProposals";

/** The longest reason the gateway keeps (`fieldProposals.js` `REASON_CAP`). */
export const REASON_MAX = 500;

export function ProposalAsk({
  proposal,
  more,
  canAnswer,
  onApprove,
  onDecline,
}: {
  proposal: AgentProposal;
  /** How many more wait on this row after this one. */
  more: number;
  canAnswer: boolean;
  onApprove: () => void;
  onDecline: (reason: string | null) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [asking, setAsking] = useState(false);
  const words = proposalWords(proposal) + (more > 0 ? ` · ${more} more` : "");
  return (
    <View style={styles.ask} testID="projects-proposal">
      <Text variant="meta" style={styles.words} testID="projects-proposal-words">
        {words}
      </Text>
      {canAnswer ? (
        <View style={styles.buttons}>
          <TextLink label="Approve" onPress={onApprove} accessibilityLabel={`Approve ${words}`} style={styles.link} testID="projects-proposal-approve" />
          <Text variant="meta" style={styles.words}>
            ·
          </Text>
          <TextLink label="Decline" onPress={() => setAsking(true)} accessibilityLabel={`Decline ${words}`} style={styles.link} testID="projects-proposal-decline" />
        </View>
      ) : null}
      {asking ? (
        <DeclineDialog
          proposal={proposal}
          onCancel={() => setAsking(false)}
          onDecline={(reason) => {
            setAsking(false);
            onDecline(reason);
          }}
        />
      ) : null}
    </View>
  );
}

function DeclineDialog({ proposal, onCancel, onDecline }: { proposal: AgentProposal; onCancel: () => void; onDecline: (reason: string | null) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [reason, setReason] = useState("");
  const sheet = densityFor(useWindowDimensions().width) === "compact";
  const who = proposal.by ?? "The agent";
  const send = () => onDecline(reason.trim() === "" ? null : reason.trim());
  return (
    <Dialog title={`Decline ${changeWords(proposal)}?`} onClose={onCancel} sheet={sheet} testID="projects-decline-dialog">
      <Text variant="paneSub" style={styles.lede}>
        {`The project keeps what it has. ${who} is told by mail, with your reason if you give one.`}
      </Text>
      <TextField
        label="Reason"
        optional
        size="md"
        value={reason}
        onChangeText={setReason}
        maxLength={REASON_MAX}
        autoFocus
        placeholder="Why not"
        onSubmitEditing={send}
        testID="projects-decline-reason"
      />
      <DialogActions>
        <Button label="Cancel" variant="dialog" onPress={onCancel} />
        <Button label="Decline" variant="dialogPrimary" onPress={send} testID="projects-decline-confirm" />
      </DialogActions>
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The words are never cut (the value is the point): on a phone the buttons wrap under them instead.
    ask: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: space.x2 },
    words: { color: colors.muted },
    /** Approve and Decline stay together when they wrap: links, as the canvas draws a secondary action, not boxed buttons. */
    buttons: { flexDirection: "row", alignItems: "baseline", gap: space.x1 },
    link: { paddingVertical: 2 },
    lede: { marginBottom: space.x2 },
  });
