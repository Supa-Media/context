/**
 * Invite friends: up to three addresses, each sent an invite.
 *
 * Opened from the account menu and from "You're set up." (the referrals
 * artboard, approved 2026-09-29). One field, a row of dots for what is left,
 * and the invites already sent with what became of each. A waiting invite can
 * be cancelled, with Undo instead of a confirm; everything else is read from
 * the server, so the list is always what actually happened.
 *
 * Only mounted while open and only where there is a Convex client, so the
 * fixtures and the homepage demo never subscribe.
 */

import { Dialog, DialogActions } from "../design/components/Dialog";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { Button } from "../design/components/Button";
import { TextField } from "../design/components/Input";
import { StatusWords, type StatusTone } from "../design/components/StatusWords";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { UndoLine } from "../design/components/UndoLine";
import { useThemedStyles, type Colors } from "../design/theme";
import { pointerType as t, radii } from "../design/tokens";
import { blocker, describeInvite, menuDetail, sendError, UNDO_SHOWN_MS, type MyInvites, type Tone } from "./invites";

type Notice = { tone: "ok" | "error"; text: string; undo?: Id<"referralInvites"> };

export function InviteFriendsDialog({ onClose }: { onClose: () => void }) {
  const mine = useQuery(api.functions.referrals.mine, {});
  const send = useMutation(api.functions.referrals.send);
  const cancel = useMutation(api.functions.referrals.cancel);
  const undoCancel = useMutation(api.functions.referrals.undoCancel);
  return <InviteFriendsView onClose={onClose} mine={mine} send={send} cancel={cancel} undoCancel={undoCancel} />;
}

/**
 * The dialog with its server calls passed in, so a fixture can draw every state
 * without a Convex client. `InviteFriendsDialog` is the only caller and wires
 * the real queries and mutations.
 */
export function InviteFriendsView({
  onClose,
  mine,
  send,
  cancel,
  undoCancel,
}: {
  onClose: () => void;
  mine: MyInvites | null | undefined;
  send: (args: { email: string }) => Promise<{ status: string }>;
  cancel: (args: { inviteId: Id<"referralInvites"> }) => Promise<{ changed: boolean }>;
  undoCancel: (args: { inviteId: Id<"referralInvites"> }) => Promise<{ changed: boolean }>;
}) {
  const styles = useThemedStyles(makeStyles);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // Undo is a moment, not a standing offer.
  useEffect(() => {
    if (notice?.undo === undefined) return;
    const timer = setTimeout(() => setNotice(null), UNDO_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const stop = mine === undefined || mine === null ? null : blocker(mine);
  // None while invites are locked or paused: the blocker line says why, so no "N left" above it.
  const badge = menuDetail(mine);
  const canSend = mine !== undefined && mine !== null && stop === null && email.trim().length > 3 && !busy;

  async function submit() {
    if (!canSend) return;
    const typed = email.trim();
    setBusy(true);
    setNotice(null);
    try {
      const result = await send({ email: typed });
      setNotice(
        result.status === "already"
          ? { tone: "ok", text: `${typed} can already sign in. Your invite wasn't used.` }
          : { tone: "ok", text: `Invite sent to ${typed}. It works for 14 days.` },
      );
      setEmail("");
    } catch (caught) {
      const code = caught instanceof ConvexError ? (caught.data as { code?: string } | undefined)?.code : undefined;
      setNotice({ tone: "error", text: sendError(code) });
    } finally {
      setBusy(false);
    }
  }

  async function cancelOne(id: Id<"referralInvites">, address: string) {
    const { changed } = await cancel({ inviteId: id }).catch(() => ({ changed: false }));
    setNotice(
      changed
        ? { tone: "ok", text: `Invite to ${address} cancelled.`, undo: id }
        : { tone: "error", text: "That invite can't be cancelled any more." },
    );
  }

  async function undo(id: Id<"referralInvites">) {
    const { changed } = await undoCancel({ inviteId: id }).catch(() => ({ changed: false }));
    setNotice(changed ? { tone: "ok", text: "Invite restored." } : { tone: "error", text: "Too late to undo." });
  }

  return (
    <Dialog
      title="Invite friends"
      onClose={onClose}
      testID="invite-friends"
      badge={badge === undefined ? null : <Text variant="meta" testID="invite-left">{badge}</Text>}
    >
      <Text variant="hint">Each invite works for one email, for 14 days.</Text>

      {mine === undefined ? (
        <View style={styles.skeleton} />
      ) : stop !== null ? (
        <Text style={styles.blocker} testID="invite-blocker">
          {stop}
        </Text>
      ) : (
        <View style={styles.field}>
          <TextField
            size="md"
            label="Friend's email"
            labelHidden
            containerStyle={styles.emailField}
            value={email}
            onChangeText={setEmail}
            onSubmitEditing={() => void submit()}
            placeholder="friend@example.com"
            accessibilityLabel="Friend's email"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            inputMode="email"
            autoFocus
            testID="invite-email"
          />
          <Button
            label={busy ? "Sending…" : "Send invite"}
            onPress={() => void submit()}
            kind="primary"
            disabled={!canSend}
            testID="invite-send"
          />
        </View>
      )}

      {notice === null ? null : notice.undo !== undefined ? (
        <UndoLine
          message={notice.text}
          tone={notice.tone === "error" ? "crit" : "neutral"}
          onUndo={() => void undo(notice.undo!)}
          undoTestID="invite-undo"
        />
      ) : (
        <View style={styles.notice} role="status">
          <Text variant={notice.tone === "error" ? "error" : "hint"} style={styles.flex}>
            {notice.text}
          </Text>
        </View>
      )}

      {mine && mine.invites.length > 0 ? (
        <ScrollView style={styles.list}>
          {mine.invites.map((invite) => {
            const said = describeInvite(invite);
            return (
              <View key={invite.id} style={styles.row} testID={`invite-row-${invite.status}`}>
                <View style={styles.flex}>
                  <Text variant="rowTitle" numberOfLines={1}>
                    {invite.email}
                  </Text>
                  <Text variant="hint">{said.sub}</Text>
                </View>
                <StatusWords tone={inviteToneOf(said.tone)}>{said.pill}</StatusWords>
                {invite.status === "pending" ? (
                  <TextLink
                    label="Cancel"
                    onPress={() => void cancelOne(invite.id as Id<"referralInvites">, invite.email)}
                    testID="invite-cancel"
                  />
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      ) : mine ? (
        <Text variant="hint">People you invite show up here.</Text>
      ) : null}

      <DialogActions>
        <Button label="Done" kind="quiet" onPress={onClose} testID="invite-done" />
      </DialogActions>
    </Dialog>
  );
}

function inviteToneOf(tone: Tone): StatusTone {
  return tone === "positive" ? "ok" : tone === "attention" ? "waiting" : tone === "negative" ? "blocked" : "done";
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    field: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    emailField: { flexGrow: 1, flexBasis: 200, minWidth: 0 },
    blocker: { fontSize: t.ui, color: colors.text2 },
    skeleton: { height: 38, borderRadius: radii.lg, backgroundColor: colors.well },
    notice: { flexDirection: "row", alignItems: "center", gap: 10 },
    list: { maxHeight: 280 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingVertical: 9,
      borderTopWidth: 1,
      borderTopColor: colors.line,
    },
    flex: { flex: 1, minWidth: 0 },
  });
