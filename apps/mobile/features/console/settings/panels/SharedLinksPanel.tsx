import { useState } from "react";
import { View } from "react-native";
import { FormError } from "../../../design/components/Input";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { baseName, displayName } from "../../files/paths";
import { RowButton, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import { useArming } from "../../useArming";
import {
  describeShareFailure,
  shareLifetime,
  type ConsoleShare,
  type ShareActions,
  type ShareFailure,
  type SharesView,
} from "../../shares/shares";

/**
 * Every live link out of this workspace, with a Revoke beside each.
 *
 * Before this panel, `listShares` and `revokeShare` existed on the control
 * plane and nothing in the console subscribed to either — "what have I
 * shared?" was unanswerable in the product. This is that answer, and nothing
 * more than it: one row per row `listShares` returns, and a Revoke that calls
 * `revokeShare` and nothing else.
 *
 * Every control here comes from `view.actions`, which is **absent** — the
 * whole object — for anyone who is not the owner of this context, and in the
 * demo. `listShares` and `revokeShare` are both owner-only on the backend, so
 * rendering Revoke for anybody else would be offering a button whose only
 * possible outcome is a permission error.
 */
export function SharedLinksPanel({ view }: { view: SharesView }) {
  const { actions } = view;
  const [open, setOpen] = useState(false);

  // A query that came back as an error is neither an empty list nor a
  // permanent "Loading…" — see `MembersSection`'s identical guard. It only
  // reaches here because `useShares` subscribes with `useQueries`.
  if (view.failure) {
    return (
      <View testID="shares-failure">
        <FormError
          headline={view.failure.headline}
          next={[view.failure.next, view.failure.detail].filter(Boolean).join(" ")}
        />
      </View>
    );
  }

  const count = view.shares.length;
  const list = open && count > 0;
  return (
    <>
      <SettingsRow
        icon="link"
        title="Shared links"
        // Nobody but an owner is told how many there are, and "None" would be a claim.
        value={view.loading ? "Loading" : count > 0 ? `${count} open` : view.readOnlyReason !== undefined ? "Only owners see these" : "None"}
        control={
          count === 0 ? null : (
            <RowButton label={open ? "Close" : "Manage"} expanded={open} accessibilityLabel={open ? "Close shared links" : "View shared links"} onPress={() => setOpen(!open)} testID="shares-view" />
          )
        }
      />
      {list ? view.shares.map((share) => <ShareRow key={share.shareId} share={share} actions={actions} />) : null}
      {list && actions === undefined && view.readOnlyReason !== undefined ? <RowNote>{view.readOnlyReason}</RowNote> : null}
    </>
  );
}

function ShareRow({
  share,
  actions,
}: {
  share: ConsoleShare;
  actions?: ShareActions;
}) {
  const [failure, setFailure] = useState<ShareFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const now = Date.now();

  /**
   * Two presses, and the second expires — the same arming `MembersSection`'s
   * Remove uses, for the same reason: revoking is immediate and takes the
   * link with it, so a mis-tap is exactly the input `useArming` guards
   * against.
   */
  const revocation = useArming(() => run(() => actions!.revoke(share.shareId)));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(describeShareFailure(error));
    } finally {
      setBusy(false);
    }
  }

  // The note's own title where the share carries it, else its file name.
  // Both come out of somebody's bucket, so both are contained for display.
  const title = share.previewTitle?.trim();
  const name = title ? isolateForDisplay(title) : displayName(baseName(share.entryPath));
  const anyone = share.audience === "anyone";
  const lifetime = share.expiresAt === undefined ? null : shareLifetime(share.expiresAt, now);

  const armed = revocation.stage !== "idle";
  return (
    <>
      <SettingsRow
        nested
        title={name}
        value={[anyone ? share.recipient : `${share.recipient} can view`, lifetime].filter(Boolean).join(" · ")}
        control={
          actions === undefined ? null : (
            <RowButton
              label={armed ? "Confirm" : "Turn off"}
              confirm={armed}
              disabled={busy}
              accessibilityLabel={
                armed
                  ? `Confirm turning off the link shared with ${share.recipient}`
                  : `Turn off the link shared with ${share.recipient} over ${share.entryPath}`
              }
              testID={`share-revoke-${share.shareId}`}
              onPress={revocation.press}
            />
          )
        }
      />
      {revocation.stage === "armed" ? (
        <RowDetail>
          <RowNote>Anyone still holding the link loses access at once. Sharing this note again makes a new link.</RowNote>
        </RowDetail>
      ) : null}
      {failure !== null ? <FormError headline={failure.headline} next={failure.next} /> : null}
    </>
  );
}
