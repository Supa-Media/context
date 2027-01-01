import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import { usePageFocus } from "./usePageFocus";
import { settingsSectionLabel } from "../../settings/sections";
import { SettingsPage } from "../../settings/rows/SettingsRow";
import { selectedContext, type ConsoleData } from "../../types";
import type { HostingMove, HostingPlace } from "../hostingMove";
import type { KnownServer } from "../serverDoor";
import { canHostLocally } from "../useLocalHosting";
import { useHostingConnection, type HostingConnection } from "../useHostingConnection";
import { useHostingMove } from "../useHostingMove";
import { useStayAwake } from "../useStayAwake";
import { ConnectMacPage } from "./ConnectMacPage";
import { HostingMovePage, moveHasPage } from "./HostingMovePage";
import { HostingPlaces } from "./HostingPlaces";

interface Props {
  data: ConsoleData;
  /** The owner, by the workspace's own answer and the account's. */
  owner: boolean;
  /** Settings closes and the notes are back on screen, with a move still going. */
  onClose?: () => void;
  /** The storage rows of a workspace in the cloud, under where it lives. */
  children?: ReactNode;
}

/** What this Mac and the move answer. */
export interface HostingAnswers {
  mac: boolean;
  move: HostingMove;
  /** `null` once this Mac is connected. */
  connection: HostingConnection | null;
}

/** Stands in for this Mac and its move, so every step can be drawn in a browser (`e2e/hostingFixture.ts`). */
export const HostingAnswersOverride = createContext<HostingAnswers | null>(null);

/** Settings, Hosting, for a workspace that lives somewhere: in the cloud, or on a Mac. */
export function HostingSection(props: Props) {
  const mac = canHostLocally();
  const move = useHostingMove(props.data);
  const connection = useHostingConnection(mac && props.owner);
  const stood = useContext(HostingAnswersOverride);
  return <HostingView {...props} {...(stood ?? { mac, move, connection })} />;
}

/**
 * The page, or the step of a move that is over it. Connecting this Mac is a step only when the Mac isn't connected,
 * and the move carries on by itself the moment it is.
 */
export function HostingView(props: Props & HostingAnswers) {
  const [connecting, setConnecting] = useState<"move" | "reach" | null>(null);
  const page = moveHasPage(props.move.state) ? props.move.state.kind : connecting !== null && props.connection !== null ? "connect" : null;
  const { ref, opening } = usePageFocus(page);
  return (
    <View ref={ref}>
      <HostingStep {...props} connecting={connecting} setConnecting={setConnecting} opening={opening} />
    </View>
  );
}

function HostingStep({ data, owner, mac, move, connection, onClose, children, connecting, setConnecting, opening }: Props & HostingAnswers & {
  connecting: "move" | "reach" | null;
  setConnecting: (what: "move" | "reach" | null) => void;
  /** Remembers the button a page is opened from. */
  opening: () => void;
}) {
  const current = selectedContext(data);
  const here = data.files.onThisMac === true;
  const stayAwake = useStayAwake(here && owner);
  const ready = connection === null;
  const { plan } = move;
  useEffect(() => {
    if (connecting === null || !ready) return;
    setConnecting(null);
    if (connecting === "move") plan?.("mac");
  }, [connecting, ready, plan, setConnecting]);
  if (current === null) return null;
  const handle = `@${current.slug}`;

  if (moveHasPage(move.state)) return <HostingMovePage handle={handle} move={move} onKeepWriting={onClose} />;
  if (connecting !== null && connection !== null) {
    const email = data.members.members.find((member) => member.isMe)?.email;
    return <ConnectMacPage handle={handle} email={email} connection={connection} onLeave={() => setConnecting(null)} />;
  }

  const choose = (to: HostingPlace, server?: KnownServer) => {
    opening();
    if (server !== undefined) move.planOn?.(to, server);
    else if (to === "mac" && !ready) setConnecting("move");
    else plan?.(to);
  };
  return (
    <SettingsPage title={settingsSectionLabel("storage")}>
      <HostingPlaces
        workspaceId={current.id}
        handle={handle}
        place={current.hosting === "local" ? "mac" : "cloud"}
        owner={owner}
        shared={current.kind === "shared"}
        macApp={mac}
        here={here}
        move={move}
        connection={connection}
        host={data.macHost}
        hosting={stayAwake === undefined ? data.macHosting : { ...data.macHosting, stayAwake }}
        now={Date.now()}
        onMove={choose}
        onConnect={() => {
          opening();
          setConnecting("reach");
        }}
      />
      {children}
    </SettingsPage>
  );
}
