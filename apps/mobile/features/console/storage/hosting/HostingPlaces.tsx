import type { ReactNode } from "react";
import { Switch } from "../../../design/components/Switch";
import { RowButton, SettingsGroup, SettingsRow } from "../../settings/rows/SettingsRow";
import { relativeTime } from "../../format";
import { opensLocalNotes } from "../../files/device/localNotesDoor";
import { EXPERIMENTAL } from "./experimental";
import { placeName } from "./hostingWords";
import type { HostingMove, HostingPlace } from "../hostingMove";
import { LocalHostingRow } from "../LocalHostingRow";
import { opensOwnWindow } from "../useLocalHosting";
import { awayWords, macName, type MacHost, type MacHosting } from "../macHost";
import type { KnownServer } from "../serverDoor";
import type { HostingConnection } from "../useHostingConnection";

export interface HostingPlacesProps {
  workspaceId: string;
  handle: string;
  place: HostingPlace;
  owner: boolean;
  /** Personal workspaces stay in the cloud: only a shared one can live on a Mac. */
  shared: boolean;
  /** This window is the Mac app, and can keep a workspace. */
  macApp: boolean;
  /** This window is reading the workspace from the Mac it is on. */
  here: boolean;
  move: HostingMove;
  /** This Mac isn't connected to the owner's account; `null` when it is. */
  connection: HostingConnection | null;
  host?: MacHost;
  hosting?: MacHosting;
  now: number;
  onMove: (to: HostingPlace, server?: KnownServer) => void;
  onConnect: () => void;
}

/** Settings, Hosting: where the workspace lives, who reaches it there, and the way to move it. */
export function HostingPlaces(props: HostingPlacesProps) {
  return (
    <>
      <Arrived {...props} />
      {props.place === "cloud" ? <InCloud {...props} /> : props.here ? <OnThisMac {...props} /> : <OnAnotherMac {...props} />}
    </>
  );
}

/** What the last move did, until it is put away. */
function Arrived({ handle, move }: HostingPlacesProps) {
  if (move.state.kind !== "done") return null;
  return (
    <SettingsGroup testID="hosting-moved">
      <SettingsRow
        icon={move.state.to === "mac" ? "device" : "cloud"}
        title={`${handle} moved`}
        tone="ok"
        value={move.state.to === "mac" ? `Every note is on ${placeName("mac", move.on)}` : "Every note is in the cloud"}
        control={<RowButton label="Done" accessibilityLabel="Put away the message about the move" onPress={move.close} />}
      />
    </SettingsGroup>
  );
}

const Lives = ({ handle, children }: { handle: string; children: ReactNode }) => (
  <SettingsGroup title={`${handle} lives here`} testID="hosting-lives">{children}</SettingsGroup>
);

function InCloud({ handle, owner, shared, macApp, move, onMove }: HostingPlacesProps) {
  return (
    <>
      <Lives handle={handle}>
        <SettingsRow icon="cloud" title="Context Cloud" tone="ok" value="On. Open it from any device, any time." />
      </Lives>
      {!owner || !shared ? null : (
        <SettingsGroup title="Move it to a computer" testID="hosting-move">
          {macApp ? (
            <SettingsRow
              icon="device"
              title="This computer"
              tag={EXPERIMENTAL}
              wrap
              value={move.plan === undefined ? "Update the Context app to move it here." : "Works offline. Other devices reach it while it’s awake."}
              control={move.plan === undefined ? null : <MoveHere to="this computer" onPress={() => onMove("mac")} />}
            />
          ) : null}
          {(move.servers ?? []).map((server) => (
            <SettingsRow
              key={server.id}
              icon="drive"
              title={server.name}
              tag={EXPERIMENTAL}
              wrap
              tone={server.online ? undefined : "waiting"}
              value={server.online ? "Works while it’s on and online." : "Offline. Turn it on to move there."}
              control={server.online ? <MoveHere to={server.name} at={server.id} onPress={() => onMove("mac", server)} /> : null}
              testID={`hosting-server-${server.id}`}
            />
          ))}
          <SettingsRow
            icon="device"
            title={macApp ? "Another computer" : "Your computer"}
            tag={EXPERIMENTAL}
            wrap
            value={macApp ? "Open the Context app on that computer, then come back to this page there." : "Open the Context app on your computer, then come back to this page there."}
          />
        </SettingsGroup>
      )}
    </>
  );
}

const REACH = {
  devices: { icon: "phone", title: "You, on your other devices" },
  people: { icon: "people", title: "People in the workspace" },
  apps: { icon: "plugin", title: "AI apps and Tex" },
} as const;

function OnThisMac({ handle, owner, move, connection, hosting, now, onMove, onConnect }: HostingPlacesProps) {
  const { reach, stayAwake, backup } = hosting ?? {};
  return (
    <>
      <Lives handle={handle}>
        <SettingsRow icon="device" title="This computer" tag={EXPERIMENTAL} tone="ok" value="On. Opens and saves with no internet." />
        {connection === null || connection.state === "checking" ? null : (
          <SettingsRow
            icon="phone"
            title="Your other devices"
            tone="waiting"
            value="Can’t reach it until this computer is connected"
            control={<RowButton label="Connect" accessibilityLabel="Connect this computer" onPress={onConnect} testID="hosting-connect-open" />}
          />
        )}
      </Lives>
      {reach === undefined || reach.length === 0 ? null : (
        <SettingsGroup title="Who can reach it while this computer is awake">
          {reach.map(({ id, on, detail, set }) => (
            <SettingsRow key={id} {...REACH[id]} value={detail} control={<Switch value={on} label={REACH[id].title} onValueChange={set} testID={`hosting-reach-${id}`} />} />
          ))}
        </SettingsGroup>
      )}
      {stayAwake === undefined && backup === undefined ? null : (
        <SettingsGroup title="Keep it safe">
          {stayAwake === undefined ? null : (
            <SettingsRow icon="clock" title="Stay awake while plugged in" wrap value="So your other devices can reach it. A laptop still sleeps with its lid closed." control={<Switch value={stayAwake.on} label="Stay awake while plugged in" onValueChange={stayAwake.set} testID="hosting-stay-awake" />} />
          )}
          {backup === undefined ? null : (
            <SettingsRow
              icon="shield"
              title="Backup"
              value={`Cloud copy from ${relativeTime(backup.at, now)}`}
              control={backup.now === undefined ? null : <RowButton label={backup.busy ? "Backing up…" : "Back up now"} disabled={backup.busy} onPress={backup.now} testID="hosting-backup" />}
            />
          )}
        </SettingsGroup>
      )}
      {!owner ? null : (
        <SettingsGroup title="Move it" testID="hosting-move">
          <SettingsRow
            icon="cloud"
            title="Context Cloud"
            wrap
            value={move.plan === undefined ? "Update the Context app to move it to the cloud." : "Always on, no computer needed."}
            control={move.plan === undefined ? null : <MoveHere to="Context Cloud" onPress={() => onMove("cloud")} />}
          />
        </SettingsGroup>
      )}
    </>
  );
}

/** On a Mac this window can't read it from: which one, whether it is awake, and what to do there. */
function OnAnotherMac({ workspaceId, handle, owner, macApp, move, host, now, onMove }: HostingPlacesProps) {
  // A server of the owner's needs nobody in front of it: what moves it is here.
  const servers = owner ? move.servers ?? [] : [];
  const server = servers.find((one) => one.here === true);
  const maybe = servers.some((one) => one.here === undefined);
  const words = awayWords({ owner, host, macApp: macApp && !opensLocalNotes(), now });
  const awake = host?.state === "awake";
  return (
    <>
      <Lives handle={handle}>
        <SettingsRow
          icon={server === undefined ? "device" : "drive"}
          title={server?.name ?? capital(macName(host, owner))}
          tag={EXPERIMENTAL}
          wrap
          tone={awake ? "ok" : host?.state === "asleep" || host?.state === "unreachable" ? "waiting" : undefined}
          value={awake ? "Awake" : words.detail}
          control={(host?.state === "asleep" || host?.state === "unreachable") && host.retry !== undefined ? <RowButton label="Check again" onPress={host.retry} /> : null}
          testID="hosting-away"
        />
        {owner && macApp && opensOwnWindow() ? <LocalHostingRow workspaceId={workspaceId} /> : null}
      </Lives>
      <SettingsGroup title="Move it">
        <SettingsRow
          icon="cloud"
          title="Context Cloud"
          wrap
          value={server !== undefined ? "Always on, no computer needed." : maybe ? "Open the Context app on that computer, or turn your server on, then come back to this page." : owner ? "Open the Context app on that computer, then come back to this page there." : "Only its owner can move it, from that computer."}
          control={server === undefined ? null : <MoveHere to="Context Cloud" onPress={() => onMove("cloud", server)} />}
        />
      </SettingsGroup>
    </>
  );
}

const MoveHere = ({ to, at, onPress }: { to: string; /** Which of several. */ at?: string; onPress: () => void }) => (
  <RowButton label="Move here" accessibilityLabel={`Move to ${to}`} onPress={onPress} testID={at === undefined ? "hosting-move-here" : `hosting-move-here-${at}`} />
);

const capital = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
