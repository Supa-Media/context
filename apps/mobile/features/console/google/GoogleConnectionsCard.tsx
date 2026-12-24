import { useState, type ReactNode } from "react";
import type { StatusTone } from "../../design/components/StatusWords";
import { FormError } from "../../design/components/Input";
import { RowButton, RowButtons, RowControls, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsRow } from "../settings/rows/SettingsRow";
import { GOOGLE_REDIRECT_ORIGINS, type GoogleSyncServices } from "./google";
import {
  SERVICE_TITLES,
  accountStatus,
  isDisconnected,
  enabledServices,
  listWords,
  needsReconnect,
  readOnlyOf,
  type GoogleService,
} from "./googleStatus";
import { aiMissingSentence, useGoogleAiAccess, type GoogleAiRow } from "./useGoogleAiAccess";
import { useGoogleStart } from "./useGoogleStart";
import { cameFromTex } from "../../auth/gmailFirst/fromTex";
import { rememberGmailFirst } from "../../auth/gmailFirst/gmailFirst";
import { narrowedSentence, reconnectWarning, type NarrowedProduct } from "./reconnectWords";

/** What each status reads as: a grant Google refuses waits on the person; a disconnected account is words alone. */
const TONES: Record<ReturnType<typeof accountStatus>["tone"], StatusTone> = { ok: "ok", warn: "waiting", crit: "waiting", off: "quiet" };

export { accountStatus } from "./googleStatus";

export interface GoogleSyncSchedule {
  intervalMinutes: number;
  /** Has a pass ever actually read mail from this account? */
  everSynced: boolean;
  /**
   * A cursor exists, so the next pass will read whatever arrives.
   *
   * Separate from `everSynced` because forward-only makes them genuinely
   * different: the pass that establishes a cursor reads nothing, by design,
   * and a card that treated it as a sync would show a mailbox as current
   * before a single message had been read — the same confusion this block
   * exists to end, one state later.
   */
  cursorReady: boolean;
  /** The last pass ran out of history pages and there is more to drain. */
  catchingUp: boolean;
  /** When a pass last finished, successfully or not. */
  lastAttemptAt?: number;
  nextDueAt?: number;
  lastFailureAt?: number;
  lastFailureCode?: string;
  lastFailure?: string;
}

export interface GoogleConnection {
  connectionId: string;
  email: string;
  syncServices: GoogleSyncServices;
  /**
   * Services the grant lets Context read but not act through. Settings said
   * "Connected" over these while Tex told @blessing it could only read her
   * calendar (2026-10-23); now the row says so, with its Reconnect.
   */
  readOnly?: GoogleService[];
  syncStatus: string;
  /**
   * How often this account is polled, and how the last poll went.
   *
   * Required rather than optional on purpose: every site that builds one of
   * these has to say whether this connection has ever synced, because "it
   * looks connected" and "it is actually syncing" being the same screen is the
   * defect this card is being changed to fix.
   */
  sync: GoogleSyncSchedule;
  lastSyncStartedAt?: number;
  lastSyncCompletedAt?: number;
  errorCode?: string;
  lastError?: string;
  /** The last reconnect came back with less than the account had, so nothing changed. */
  narrowed?: { at: number; missing: NarrowedProduct[] };
  /** What a grant Google cut short leaves out, when that is why it needs a reconnect. */
  leftOut?: GoogleService[];
  gmail?: {
    backfillDays: number;
    folders: Array<"inbox" | "sent">;
    destinationFolder: string;
    destinationPath: string;
    historyCursorReady: boolean;
    lastSyncedAt?: number;
    /** Why this service's last turn failed; absent once it syncs again. */
    lastFailure?: string;
  };
  calendar?: {
    destinationFolder: string;
    destinationPath: string;
    syncCursorReady: boolean;
    lastSyncedAt?: number;
    /** Why this service's last turn failed; absent once it syncs again. */
    lastFailure?: string;
  };
  chat?: {
    destinationFolder: string;
    destinationPath: string;
    cursorCount: number;
    lastSyncedAt?: number;
    /** Why this service's last turn failed; absent once it syncs again. */
    lastFailure?: string;
  };
  syncRun?: {
    runId: string;
    mode: "backfill";
    services: Array<"gmail" | "calendar" | "chat">;
    status: "queued" | "running" | "complete" | "failed";
    requestedBackfillDays: number;
    totalUnits: number;
    completedUnits: number;
    itemsFound?: number;
    daysWithMail?: number;
    bytesWritten?: number;
    currentService?: "gmail" | "calendar" | "chat";
    currentUnit?: string;
    startedAt?: number;
    completedAt?: number;
    errorCode?: string;
    lastError?: string;
  };
}

/**
 * What an owner can do to a connected account, which is now exactly two things.
 *
 * `saveDestination` and `saveSyncInterval` were here and are gone with the
 * controls that called them (2026-09-18). Where a day lands and how often an
 * account is polled are no longer settings: every account writes to the folder
 * `defaultGoogleDestinationFolder` names and is checked every five minutes.
 * The object is still absent in full for anybody who is not this context's
 * owner, which is how connect and disconnect end up *absent* rather than
 * disabled.
 */
export interface GoogleActions {
  workspaceId: string;
  disconnect: (connectionId: string) => Promise<null>;
}


/** Google is always asked for all three at once; see `GoogleAddRow`. */
const EVERYTHING: GoogleSyncServices = { gmail: true, calendar: true, chat: true };

type StartGoogle = ReturnType<typeof useGoogleStart>;

/**
 * Every Google account this context reads, one row each (the settings board,
 * 2026-12-22): the address, its state in one line, and Manage, which opens
 * Reconnect, AI access and Disconnect under the row. A broken account wears
 * its Reconnect on the row too, because "there is no way to reconnect" is the
 * complaint that has to have an answer in sight.
 *
 * The owner gate is the object's: `actions` is absent for anybody who is not
 * this context's owner, so Add, Reconnect and Disconnect are absent rather than
 * disabled, and this component re-decides nothing.
 */
export function GoogleConnectionsCard({
  connections = [],
  actions,
  loading = false,
  old,
}: {
  connections?: GoogleConnection[];
  actions?: GoogleActions;
  loading?: boolean;
  /** The Old copies row, while there are any to answer about. */
  old?: ReactNode;
}) {
  // The Google hook needs a Convex client, so it is only mounted for an owner:
  // nobody else has anything to start.
  return actions ? (
    <OwnerGoogleCard connections={connections} actions={actions} loading={loading} old={old} />
  ) : (
    <GoogleCardBody connections={connections} loading={loading} old={old} />
  );
}

function OwnerGoogleCard(props: {
  connections: GoogleConnection[];
  actions: GoogleActions;
  loading: boolean;
  old?: ReactNode;
}) {
  const { start, ...rest } = useGoogleStart(props.actions.workspaceId);
  const google: StartGoogle = {
    ...rest,
    start: (services, loginHint) => {
      // Tex's link opens here for somebody with an email already: Google returns to the Gmail page, which goes back to
      // Messages. An account being reconnected is the one to name, so it isn't counted as there before.
      if (cameFromTex()) {
        const others = props.connections.filter((row) => !isDisconnected(row)).map((row) => row.email.toLowerCase());
        rememberGmailFirst("another", others.filter((email) => email !== loginHint?.toLowerCase()));
      }
      start(services, loginHint);
    },
  };
  const aiAsks = useGoogleAiAccess(props.actions.workspaceId);
  return <GoogleCardBody {...props} google={google} aiAsks={aiAsks} />;
}

function GoogleCardBody({
  connections,
  actions,
  loading,
  google,
  aiAsks,
  old,
}: {
  connections: GoogleConnection[];
  actions?: GoogleActions;
  loading: boolean;
  old?: ReactNode;
  google?: StartGoogle;
  aiAsks?: ReadonlyMap<string, GoogleAiRow>;
}) {
  const [reading, setReading] = useState(false);
  const empty = connections.length === 0;

  return (
    <SettingsGroup title="Mail and calendar">
      {empty && (loading || !google) ? <SettingsRow logo="google" title="Google" value={loading ? "Loading" : "Not connected"} /> : null}
      {connections.map((connection) => (
        <GoogleAccountRow
          key={connection.connectionId}
          connection={connection}
          actions={actions}
          google={google}
          aiAsk={aiAsks?.get(connection.connectionId)}
        />
      ))}
      {google && !(empty && loading) ? <GoogleAddRow google={google} first={empty} /> : null}
      {google?.state.kind === "failed" ? <FormError headline={google.state.headline} next={google.state.message} /> : null}
      {google?.redirectUri === null ? (
        <RowProblem>Connect Google in a browser at {GOOGLE_REDIRECT_ORIGINS.filter((origin) => origin.startsWith("https:")).join(" or ")}</RowProblem>
      ) : null}
      {old ?? null}
      <SettingsRow
        icon="shield"
        title="How Google data is used"
        control={
          <RowButton
            label={reading ? "Close" : "Read"}
            expanded={reading}
            accessibilityLabel={reading ? "Close how Google data is used" : "Read how Google data is used"}
            onPress={() => setReading(!reading)}
            testID="google-data-use"
          />
        }
      />
      {reading ? (
        <RowDetail>
          <RowNote>
            Your AI reads mail, calendar and chat from Google when you ask, and during check-ins and routines you allow. Nothing is copied into your notes in bulk; Tex's replies, the quotes and sources they use, check-in records and any note you save stay until you delete them.
            {actions ? "" : " Only an owner can connect or remove Google accounts."}
          </RowNote>
        </RowDetail>
      ) : null}
    </SettingsGroup>
  );
}

/** One connected account: the address, its state, and Manage. */
function GoogleAccountRow({
  connection,
  actions,
  google,
  aiAsk,
}: {
  connection: GoogleConnection;
  actions?: GoogleActions;
  google?: StartGoogle;
  /**
   * AI reads this account through its own consent, which it has not had:
   * offered under Manage while that is optional, and on the row once AI
   * cannot read the account without it.
   */
  aiAsk?: GoogleAiRow;
}) {
  const [step, setStep] = useState<"closed" | "manage" | "confirming" | "warning">("closed");
  const status = accountStatus(connection);
  const services = enabledServices(connection);
  const words = listWords(services.map((service) => SERVICE_TITLES[service]));
  const starting = google?.state.kind === "starting";
  const canReconnect = google !== undefined && google.redirectUri !== null;
  const broken = status.tone === "crit";
  const off = isDisconnected(connection);
  // Reconnect is offered on the row only when signing in again is what fixes it.
  const offerReconnect = (off || needsReconnect(connection) || readOnlyOf(connection).length > 0) && canReconnect;
  // A broken grant is fixed by reconnecting first; AI access is the next step.
  const offerAi = aiAsk?.ask === "needed" && canReconnect && !offerReconnect;

  const said = offerAi ? `${withStop(status.text)} ${aiMissingSentence(aiAsk?.missing ?? [])}` : status.text;
  const narrowed = off ? "" : narrowedSentence(connection.narrowed?.missing ?? []);
  const sentence = narrowed === "" ? said : `${withStop(said)} ${narrowed}`;

  const goToGoogle = () => google?.start(EVERYTHING, connection.email);
  // A live account is told first which boxes keep what it has; a disconnected one has nothing to keep.
  const reconnect = () => (off || services.length === 0 ? goToGoogle() : setStep("warning"));
  const allowAi = () => google?.allowAi(connection.connectionId);
  // A disconnected account has no grant to widen and nothing left to disconnect.
  const canAllowAi = aiAsk !== undefined && canReconnect && !off;
  const canDisconnect = actions !== undefined && !off;
  const manageable = canReconnect || canAllowAi || canDisconnect;
  const id = connection.connectionId;

  return (
    <>
      <SettingsRow
        logo="google"
        title={connection.email}
        value={sentence}
        tone={TONES[status.tone]}
        // A grant that expired is the one line here that has to be read whole.
        wrap={broken || narrowed !== "" || offerAi}
        control={
          <RowControls>
            {offerReconnect ? (
              <RowButton
                label={starting ? "Opening" : "Reconnect"}
                disabled={starting}
                onPress={reconnect}
                accessibilityLabel={`Reconnect ${connection.email} with Google`}
                testID={`reconnect-google-${id}`}
              />
            ) : null}
            {offerAi ? (
              <RowButton
                label={starting ? "Opening" : "Allow AI"}
                disabled={starting}
                onPress={allowAi}
                accessibilityLabel={`Allow AI access to ${connection.email}`}
                testID={`allow-ai-google-${id}`}
              />
            ) : null}
            {manageable ? (
              <RowButton
                label={step === "closed" ? "Manage" : "Close"}
                expanded={step !== "closed"}
                onPress={() => setStep(step === "closed" ? "manage" : "closed")}
                accessibilityLabel={`${step === "closed" ? "Manage" : "Close"} ${connection.email}`}
                testID={`google-account-${id}`}
              />
            ) : null}
          </RowControls>
        }
      />
      {step === "manage" ? (
        <RowDetail>
          <RowNote>{serviceLabel(connection, services)}</RowNote>
          <RowButtons stack>
            {canReconnect ? (
              <RowButton label="Reconnect" disabled={starting} accessibilityLabel={`Reconnect ${connection.email}`} onPress={reconnect} testID={`menu-reconnect-${id}`} />
            ) : null}
            {canAllowAi ? <RowButton label="Allow AI access" disabled={starting} onPress={allowAi} testID={`menu-allow-ai-${id}`} /> : null}
            {canDisconnect ? (
              <RowButton
                label="Disconnect"
                tone="danger"
                accessibilityLabel={`Disconnect ${connection.email}`}
                onPress={() => setStep("confirming")}
                testID={`menu-disconnect-${id}`}
              />
            ) : null}
          </RowButtons>
        </RowDetail>
      ) : null}
      {step === "warning" ? (
        <RowDetail>
          <RowNote>{reconnectWarning(services)}</RowNote>
          <RowButtons>
            <RowButton
              label="Continue to Google"
              accessibilityLabel={`Continue to Google to reconnect ${connection.email}`}
              onPress={() => {
                setStep("closed");
                void goToGoogle();
              }}
              testID={`continue-google-${id}`}
            />
            <RowButton label="Cancel" onPress={() => setStep("closed")} testID={`cancel-reconnect-${id}`} />
          </RowButtons>
        </RowDetail>
      ) : null}
      {step === "confirming" && actions !== undefined ? (
        <RowDetail>
          <RowNote>
            {words === "" ? `Context stops reading ${connection.email}.` : `${words} stop for ${connection.email}.`} Google ends Context's
            access to this account, for you and your AI. Notes already saved stay where they are, and you can connect it again.
          </RowNote>
          <RowButtons>
            <RowButton
              confirm
              label="Disconnect"
              onPress={() => {
                setStep("closed");
                void actions.disconnect(id);
              }}
              accessibilityLabel={words === "" ? `Disconnect ${connection.email}` : `Disconnect ${connection.email}, which stops ${words}`}
              testID={`disconnect-google-${id}`}
            />
            <RowButton label="Cancel" onPress={() => setStep("closed")} testID={`keep-google-${id}`} />
          </RowButtons>
        </RowDetail>
      ) : null}
    </>
  );
}

/** Each service in words with its own health, so which of them is stuck can be read. */
function serviceLabel(connection: GoogleConnection, services: GoogleService[]): string {
  if (services.length === 0) return "No services granted";
  const said = (service: GoogleService) =>
    isDisconnected(connection) ? "disconnected" : needsReconnect(connection) ? "stopped" : readOnlyOf(connection).includes(service) ? "read only" : "connected";
  return services.map((service) => `${SERVICE_TITLES[service]} ${said(service)}`).join(", ");
}

/**
 * Adding an account, which asks Google for all three products at once.
 *
 * There is no product picker: Google's verification is project-wide and an
 * active OAuth request has to match the scopes submitted in Cloud Console, so
 * a toggle here would be a control that lies about what consent it asks for.
 */
function GoogleAddRow({ google, first }: { google: StartGoogle; first: boolean }) {
  const starting = google.state.kind === "starting";
  return (
    <SettingsRow
      logo="google"
      title={first ? "Google" : "Another Google account"}
      value={first ? "Not connected" : null}
      control={
        <RowButton
          label={starting ? "Opening" : first ? "Connect" : "Add"}
          accessibilityLabel={first ? "Connect Google" : "Add a Google account"}
          disabled={starting || google.redirectUri === null}
          onPress={() => google.start(EVERYTHING)}
          testID="connect-google"
        />
      }
    />
  );
}

/** "Connected" ends a sentence when another follows it on the row. */
function withStop(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
