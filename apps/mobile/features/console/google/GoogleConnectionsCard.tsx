import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Dot } from "../../design/components/Dot";
import { Menu } from "../../design/components/Menu";
import type { Anchor } from "../../design/components/popoverPlacement";
import type { MenuItem } from "../files/menuItem";
import { FormError } from "../../design/components/Input";
import { Icon, type IconName } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { pointerType as t } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { GOOGLE_REDIRECT_ORIGINS, type GoogleSyncServices } from "./google";
import {
  SERVICE_TITLES,
  accountStatus,
  isDisconnected,
  enabledServices,
  listWords,
  needsReconnect,
  readOnlyOf,
  serviceTone,
  type GoogleService,
} from "./googleStatus";
import { aiMissingSentence, useGoogleAiAccess, type GoogleAiRow } from "./useGoogleAiAccess";
import { useGoogleStart } from "./useGoogleStart";
import { cameFromTex } from "../../auth/gmailFirst/fromTex";
import { rememberGmailFirst } from "../../auth/gmailFirst/gmailFirst";
import { narrowedSentence, reconnectWarning, type NarrowedProduct } from "./reconnectWords";
import { radii } from "../../design/tokens/radii";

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


/** The mark for each service, on the row and in its folders. */
const SERVICE_ICONS: Record<GoogleService, IconName> = {
  gmail: "mail",
  calendar: "calendar",
  chat: "chat",
};

/** Google is always asked for all three at once; see `GoogleAddRow`. */
const EVERYTHING: GoogleSyncServices = { gmail: true, calendar: true, chat: true };

type StartGoogle = ReturnType<typeof useGoogleStart>;

/**
 * Every Google account this context reads, one row each.
 *
 * ## The shape (owner's pick, board 2, 2026-10-17)
 *
 * A row is the address, one short sentence, and a mark per service with its
 * own health dot, so which of Email, Calendar or Chat is stuck shows at a
 * glance. Everything there is to do to an account — Reconnect, its folders and
 * times, Disconnect — is in one menu behind "…", so the page carries no
 * buttons for the action nobody came to take. The one exception is a broken
 * account: its Reconnect is also on the row itself, because "there is no way
 * to reconnect" is the complaint this layout answers.
 *
 * Where a day lands and how often an account is polled are facts, stated once
 * under the list, not settings.
 *
 * The owner gate is the object's: `actions` is absent for anybody who is not
 * this context's owner, so Add, Reconnect and Disconnect are absent rather than
 * disabled, and this component re-decides nothing.
 */
export function GoogleConnectionsCard({
  connections = [],
  actions,
  loading = false,
}: {
  connections?: GoogleConnection[];
  actions?: GoogleActions;
  loading?: boolean;
}) {
  // The Google hook needs a Convex client, so it is only mounted for an owner:
  // nobody else has anything to start.
  return actions ? (
    <OwnerGoogleCard connections={connections} actions={actions} loading={loading} />
  ) : (
    <GoogleCardBody connections={connections} loading={loading} />
  );
}

function OwnerGoogleCard(props: {
  connections: GoogleConnection[];
  actions: GoogleActions;
  loading: boolean;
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
}: {
  connections: GoogleConnection[];
  actions?: GoogleActions;
  loading: boolean;
  google?: StartGoogle;
  aiAsks?: ReadonlyMap<string, GoogleAiRow>;
}) {
  const styles = useThemedStyles(makeStyles);
  const empty = connections.length === 0;

  return (
    <View>
      <View style={styles.card}>
        {empty && !(actions && !loading) ? (
          <View style={styles.row}>
            <Text variant="rowSub">
              {loading ? "Loading Google accounts…" : "No Google account connected yet."}
            </Text>
          </View>
        ) : null}
        {connections.map((connection, index) => (
          <GoogleAccountRow
            key={connection.connectionId}
            connection={connection}
            actions={actions}
            google={google}
            aiAsk={aiAsks?.get(connection.connectionId)}
            first={index === 0}
          />
        ))}
        {google ? <GoogleAddRow google={google} first={empty} /> : null}
      </View>

      {google?.state.kind === "failed" ? (
        <View style={styles.failure}>
          <FormError headline={google.state.headline} next={google.state.message} />
        </View>
      ) : null}
      {google?.redirectUri === null ? (
        <Text variant="foot" style={styles.note}>
          Google connect works in a browser at {GOOGLE_REDIRECT_ORIGINS.join(" or ")}.
        </Text>
      ) : null}
      <Text variant="foot" style={styles.note}>
        Your AI reads mail, calendar and chat from Google when you ask, and during check-ins and routines you allow. Nothing is copied into your notes in bulk; Tex's replies, the quotes and sources they use, check-in records and any note you save stay until you delete them.
        {actions ? "" : " Only an owner can connect or remove Google accounts."}
      </Text>
    </View>
  );
}

type RowAction = "reconnect" | "allow-ai" | "disconnect";

/** One connected account: the address, one sentence, its services, and "…". */
function GoogleAccountRow({
  connection,
  actions,
  google,
  aiAsk,
  first,
}: {
  connection: GoogleConnection;
  actions?: GoogleActions;
  google?: StartGoogle;
  /**
   * AI reads this account through its own consent, which it has not had:
   * offered in the menu while that is optional, and on the row once AI
   * cannot read the account without it.
   */
  aiAsk?: GoogleAiRow;
  first: boolean;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const triggerRef = useRef<View>(null);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [warning, setWarning] = useState(false);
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
  const tint = broken ? styles.critText : null;

  const goToGoogle = () => google?.start(EVERYTHING, connection.email);
  // A live account is told first which boxes keep what it has; a disconnected one has nothing to keep.
  const reconnect = () => (off || services.length === 0 ? goToGoogle() : setWarning(true));
  const allowAi = () => google?.allowAi(connection.connectionId);
  const items: MenuItem<RowAction>[] = [
    ...(canReconnect
      ? [{ id: "reconnect" as const, label: "Reconnect with Google", testID: `menu-reconnect-${connection.connectionId}` }]
      : []),
    // A disconnected account has no grant to widen and nothing left to disconnect.
    ...(aiAsk !== undefined && canReconnect && !off
      ? [{ id: "allow-ai" as const, label: "Allow AI access", testID: `menu-allow-ai-${connection.connectionId}` }]
      : []),
    ...(actions === undefined || off
      ? []
      : [{
          id: "disconnect" as const,
          label: "Disconnect",
          danger: true,
          separatorBefore: true,
          testID: `menu-disconnect-${connection.connectionId}`,
        }]),
  ];
  const choose = (id: RowAction) => {
    setMenu(null);
    if (id === "reconnect") reconnect();
    if (id === "allow-ai") allowAi();
    if (id === "disconnect") setConfirming(true);
  };
  const openMenu = () => {
    // The button's own rect: `Menu` places it flush with the button's end edge, under it.
    const fallback = { x: 0, y: 0 };
    setMenu(fallback);
    triggerRef.current?.measureInWindow?.((x, y, width, height) => {
      setMenu({ x, y, width, height });
    });
  };

  return (
    <View style={first ? null : styles.divided}>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text variant="rowTitle" numberOfLines={1}>
            {connection.email}
          </Text>
          <Text
            variant="rowSub"
            style={[styles.rowSub, tint]}
            /*
              Announced when it changes rather than only drawn: a grant that
              expired while somebody had this screen open is the one line on
              it that has to reach a reader who is not looking at it.
            */
            role={broken ? "status" : undefined}
          >
            {sentence}
            {offerReconnect ? " " : ""}
            {offerReconnect ? (
              <TextLink
                onPress={reconnect}
                disabled={starting}
                style={{ fontSize: t.meta }}
                accessibilityLabel={`Reconnect ${connection.email} with Google`}
                testID={`reconnect-google-${connection.connectionId}`}
                label={starting ? "Opening Google…" : "Reconnect"}
              />
            ) : null}
            {offerAi ? " " : ""}
            {offerAi ? (
              <TextLink
                onPress={allowAi}
                disabled={starting}
                style={{ fontSize: t.meta }}
                accessibilityLabel={`Allow AI access to ${connection.email}`}
                testID={`allow-ai-google-${connection.connectionId}`}
                label={starting ? "Opening Google…" : "Allow AI access"}
              />
            ) : null}
          </Text>
        </View>
        <View
          style={styles.services}
          accessibilityRole="text"
          accessibilityLabel={serviceLabel(connection, services)}
        >
          {services.map((service) => (
            <View key={service} style={styles.serviceMark}>
              <Icon name={SERVICE_ICONS[service]} size={13} color={colors.text2} />
              <Dot tone={serviceTone(connection, service)} size={9} style={styles.serviceDot} />
            </View>
          ))}
        </View>
        {items.length > 0 ? (
          <View ref={triggerRef}>
            <Pressable
              onPress={openMenu}
              style={styles.more}
              accessibilityRole="button"
              aria-haspopup="menu"
              accessibilityLabel={`More for ${connection.email}`}
              testID={`google-account-${connection.connectionId}`}
            >
              <Icon name="more" size={16} color={colors.muted} />
            </Pressable>
          </View>
        ) : null}
      </View>
      {menu !== null ? (
        <Menu<RowAction>
          items={items}
          title={connection.email}
          titleDetail={sentence}
          anchor={menu}
          onSelect={choose}
          onDismiss={() => setMenu(null)}
        />
      ) : null}
      {warning ? (
        <View style={styles.confirm}>
          <Text variant="rowSub" role="status">
            {reconnectWarning(services)}
          </Text>
          <View style={styles.confirmActions}>
            <TextLink
              onPress={() => {
                setWarning(false);
                void goToGoogle();
              }}
              accessibilityLabel={`Continue to Google to reconnect ${connection.email}`}
              testID={`continue-google-${connection.connectionId}`}
              label="Continue to Google"
            />
            <Text
              variant="rowTitle"
              role="button"
              onPress={() => setWarning(false)}
              style={styles.keep}
              testID={`cancel-reconnect-${connection.connectionId}`}
            >
              Cancel
            </Text>
          </View>
        </View>
      ) : null}
      {confirming && actions !== undefined ? (
        <View style={styles.confirm}>
          <Text variant="rowSub" role="status">
            {words === ""
              ? `Context stops reading ${connection.email}. Google ends Context's access to this account, for you and your AI. Notes already saved stay where they are, and you can connect it again.`
              : `${words} stop for ${connection.email}. Google ends Context's access to this account, for you and your AI. Notes already saved stay where they are, and you can connect it again.`}
          </Text>
          <View style={styles.confirmActions}>
            {/*
              Red text rather than a filled button: disconnecting is undone by
              connecting again and deletes nothing, so it is not a delete.
            */}
            <Text
              variant="rowTitle"
              role="button"
              onPress={() => {
                setConfirming(false);
                void actions.disconnect(connection.connectionId);
              }}
              style={styles.disconnect}
              accessibilityLabel={
                words === ""
                  ? `Disconnect ${connection.email}`
                  : `Disconnect ${connection.email}, which stops ${words}`
              }
              testID={`disconnect-google-${connection.connectionId}`}
            >
              Disconnect
            </Text>
            <Text
              variant="rowTitle"
              role="button"
              onPress={() => setConfirming(false)}
              style={styles.keep}
              testID={`keep-google-${connection.connectionId}`}
            >
              Keep it
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** The marks in words, with each one's health: an icon and a dot are not a label. */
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
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const starting = google.state.kind === "starting";
  return (
    <Pressable
      onPress={() => google.start(EVERYTHING)}
      disabled={starting || google.redirectUri === null}
      style={[styles.row, first ? null : styles.divided, google.redirectUri === null ? styles.busy : null]}
      accessibilityRole="button"
      testID="connect-google"
    >
      <View style={styles.plus}>
        {starting ? (
          <ActivityIndicator color={colors.accent} size="small" />
        ) : (
          <Icon name="plus" size={16} color={colors.accent} />
        )}
      </View>
      <Text variant="rowTitle" style={styles.addLabel}>
        {starting ? "Opening Google…" : first ? "Connect Google" : "Add a Google account"}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /*
      Longhands, not `padding`: RN-web lets `Card`'s own paddingVertical and
      paddingHorizontal win over a shorthand. The rows carry their own.
    */
    card: { paddingVertical: 0, paddingHorizontal: 0, overflow: "hidden" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 12,
      minHeight: 58,
    },
    divided: { borderTopWidth: 1, borderTopColor: colors.line },
    rowText: { flex: 1, minWidth: 0 },
    rowSub: { marginTop: 2 },
    critText: { color: colors.critText, fontWeight: "700" },
    warnText: { color: colors.warnText },
    services: { flexDirection: "row", gap: 6, alignItems: "center", flexShrink: 0 },
    serviceMark: {
      width: 26,
      height: 26,
      borderRadius: radii.sm,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surface3,
    },
    serviceDot: {
      position: "absolute",
      right: -2,
      top: -2,
      borderWidth: 2,
      borderColor: colors.surface2,
      width: 11,
      height: 11,
      borderRadius: radii.sm,
    },
    more: {
      width: 30,
      height: 30,
      borderRadius: radii.tile,
      alignItems: "center",
      justifyContent: "center",
    },
    confirm: { paddingHorizontal: 14, paddingBottom: 12, gap: 6 },
    confirmActions: { flexDirection: "row", gap: 20, alignItems: "center" },
    keep: { color: colors.text2, fontWeight: "600", paddingVertical: 4 },
    busy: { opacity: 0.6 },
    disconnect: { color: colors.crit, fontWeight: "700", paddingVertical: 4, alignSelf: "flex-start" },
    plus: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: colors.lineStrong,
    },
    addLabel: { color: colors.accent },
    failure: { marginTop: 8 },
    note: { marginTop: 8 },
  });

/** "Connected" ends a sentence when another follows it on the row. */
function withStop(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}
