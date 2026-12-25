import { useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { TextField } from "../../../design/components/Input";
import { nameFeedback, nameStatus, normalizedName, shouldCheckAvailability } from "../../../onboarding/name";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsRow } from "../rows/SettingsRow";
import { useQueryWhileSignedIn } from "../../useQueryWhileSignedIn";

/**
 * The Username row on Settings › Profile, with Change (Dev2, 2026-11-22: "only allow people to change twice in a
 * lifetime, and let them keep their old name"). The server decides (`functions/names.ts` `changeMyUsername`); this
 * shows what it will do first: the new name, that the old one stays theirs and keeps working, and how many changes
 * are left. A former name of their own is always free to them, so it is offered without asking the server.
 */
export function UsernameRows({
  username,
  onRenamed,
  startEditing = false,
}: {
  username: string;
  /**
   * Open on the new-username box: the person came by a link that asked to change it (`?change=username`, which Tex
   * texts; Dev2, 2026-12-08). The server still decides, and nothing is saved until they press Save.
   */
  startEditing?: boolean;
  /**
   * Moves the page to the new handle, since its address names the workspace by
   * it. Handed down from the route rather than read from `expo-router` here, so
   * the render suites that mount Settings need no router.
   */
  onRenamed?: (name: string) => void;
}) {
  const { isAuthenticated } = useConvexAuth();
  const state = useQueryWhileSignedIn(api.functions.names.myUsername, isAuthenticated ? {} : "skip");
  const changeUsername = useMutation(api.functions.names.changeMyUsername);
  const [editing, setEditing] = useState(startEditing);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = state?.username ?? username;
  const former = state?.formerNames ?? [];
  const left = state?.changesLeft ?? 0;
  const wanted = normalizedName(typed);
  const ownFormer = former.includes(wanted);
  const asks = editing && !ownFormer && wanted !== current && shouldCheckAvailability(typed);
  const availability = useQueryWhileSignedIn(api.functions.names.checkNameAvailable, asks ? { name: wanted } : "skip");
  const status = ownFormer ? ({ kind: "available", normalized: wanted } as const) : nameStatus(typed, availability);
  const feedback = wanted === current && typed !== "" ? { tone: "crit" as const, message: "That is already your username." } : nameFeedback(status);
  const ready = status.kind === "available" && wanted !== current && left > 0;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const after = await changeUsername({ name: wanted });
      setEditing(false);
      setTyped("");
      onRenamed?.(after.username);
    } catch (failure) {
      const message = (failure as { data?: { message?: string } })?.data?.message;
      setError(message ?? "That didn't change. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const close = () => (setEditing(false), setTyped(""), setError(null));
  return (
    <>
      <SettingsRow
        icon="link"
        title="Username"
        value={former.length === 0 ? `@${current}` : `@${current} · also ${former.map((name) => `@${name}`).join(", ")}`}
        valueTestID="username-current"
        control={
          state === undefined || state === null || left === 0 || editing ? null : (
            <RowButton label="Change" accessibilityLabel="Change your username" onPress={() => setEditing(true)} testID="username-change" />
          )
        }
      />
      {editing ? (
        <RowDetail>
          <TextField
            label="New username"
            value={typed}
            onChangeText={setTyped}
            placeholder={current}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            error={feedback?.tone === "crit" ? feedback.message : undefined}
            hint={feedback?.tone === "crit" ? undefined : ownFormer ? `@${wanted} is one of yours.` : feedback?.message}
            testID="username-input"
          />
          {/* Said before the choice: a change is one of two for good, and the old name is not given up. */}
          <RowNote>{`@${current} stays yours and keeps working. ${left === 1 ? "This is your last change." : `${left} changes left.`}`}</RowNote>
          {error !== null ? <RowProblem testID="username-error">{error}</RowProblem> : null}
          <RowButtons>
            <RowButton
              label="Save"
              accessibilityLabel={ready ? `Change to @${wanted}` : "Save"}
              disabled={!ready || busy}
              onPress={() => void save()}
              testID="username-save"
            />
            <RowButton label="Cancel" onPress={close} testID="username-cancel" />
          </RowButtons>
        </RowDetail>
      ) : null}
    </>
  );
}
