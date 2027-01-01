/** What else can be done to the open topic, in the ••• beside Mark done: hand it over, put it off, archive it, mark it unread. */

import { useState } from "react";
import { View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { useMenuAnchor } from "../../../../design/components/menuAnchor";
import { Popover } from "../../../../design/components/Popover";
import { space } from "../../../../design/tokens";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import type { MenuItem } from "../../../files/menuItem";
import type { MailApi, MailParty } from "../data/types";
import { usePhoneShell } from "../../../phoneShell/PhoneShellContext";
import { CapsuleKey } from "../../../phoneShell/PhoneKeys";
import { useMailLook } from "./look";
import { HandOver, type HandedOver } from "./HandOver";
import { keepFocus } from "./keepFocus";
import { laterItems, REMIND, untilOf, WhenBox, type LaterItem } from "./LaterMenu";

type Item = "hand" | "later" | "archive" | "unread" | "mute" | LaterItem;

export function TopicMenu({ topic, api, me, inIt, yours, later, archived, onArchive, onHand, onLate, onUnread, muted, onMute }: {
  topic: string;
  api: MailApi;
  me: string;
  inIt: readonly MailParty[];
  yours: ReadonlySet<string>;
  /** Putting it off; null where it is done or archived. */
  later: { /** When it is back, for one put off already. */ back: string | null; now: () => number; onPut: (until: number | null) => void } | null;
  archived: boolean;
  /** Archives it for the reader, or brings it back; null where it is done. */
  onArchive: (() => void) | null;
  /** Null where nothing can be sent now. */
  onHand: ((to: MailParty) => Promise<HandedOver>) | null;
  onLate: (words: string) => void;
  /** Null where its row is not held to mark. */
  onUnread: (() => void) | null;
  muted: boolean;
  /** Null where it has not reached the server. */
  onMute: (() => void) | null;
}) {
  const trigger = useMenuAnchor();
  const { compact } = useMailLook();
  /** In the head of the phone's tabs, one of its capsule's keys. */
  const phone = usePhoneShell() !== null && compact;
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [hand, setHand] = useState<Anchor | null>(null);
  const [when, setWhen] = useState<Anchor | null>(null);
  const shutWhen = () => {
    keepFocus("agent-mail-topic-more");
    setWhen(null);
  };
  const items = (): MenuItem<Item>[] => [
    ...(onHand === null ? [] : [{ id: "hand" as const, label: "Hand to someone", leading: <Icon name="share" size={16} />, testID: "agent-mail-topic-hand" }]),
    ...(later === null ? [] : [{ id: "later" as const, label: "Remind me later", leading: <Icon name="clock" size={16} />, items: laterItems(later.back !== null, later.now()), testID: "agent-mail-topic-later" }]),
    ...(onArchive === null ? [] : [{ id: "archive" as const, label: archived ? "Bring back" : "Archive", leading: <Icon name={archived ? "undo" : "archive"} size={16} />, testID: "agent-mail-topic-archive" }]),
    ...(onUnread === null ? [] : [{ id: "unread" as const, label: "Mark as unread", leading: <Icon name="mail" size={16} />, testID: "agent-mail-topic-unread" }]),
    ...(onMute === null ? [] : [{ id: "mute" as const, label: muted ? "Unmute" : "Mute", leading: <Icon name={muted ? "bell" : "bellOff"} size={16} />, testID: "agent-mail-topic-mute" }]),
  ];
  const list = items();
  if (list.length === 0) return null;
  return (
    <View ref={trigger.ref} style={{ alignSelf: "center" }}>
      {phone ? <CapsuleKey icon="more" label={`More for ${topic}`} expanded={menu !== null || hand !== null || when !== null} onPress={() => trigger.measure(setMenu)} testID="agent-mail-topic-more" /> : <Button kind="icon" size="sm" label={`More for ${topic}`} tip="More" hasPopup="menu" expanded={menu !== null || hand !== null || when !== null} onPress={() => trigger.measure(setMenu)} icon={({ color }) => <Icon name="more" size={16} color={color} />} testID="agent-mail-topic-more" />}
      {menu === null ? null : (
        <Menu<Item>
          items={list}
          anchor={menu}
          onSelect={(id) => {
            setMenu(null);
            if (id === "hand") setHand(menu);
            else if (id === "unread") onUnread?.();
            else if (id === "mute") onMute?.();
            else if (id === "archive") onArchive?.();
            else if (id === "custom") setWhen(menu);
            else if (id !== "later") later?.onPut(untilOf(id, later.now()));
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
      {hand === null || onHand === null ? null : <HandOver api={api} me={me} inIt={inIt} yours={yours} anchor={hand} onHand={onHand} onLate={onLate} onDismiss={() => setHand(null)} />}
      {when === null || later === null ? null : (
        <Popover name="Remind me later" anchor={{ x: when.x, y: when.y, bottom: when.y + (when.height ?? 0), button: { x: when.x, y: when.y, width: when.width ?? 0, height: when.height ?? 0 } }} width={300} maxHeight={320} onDismiss={shutWhen} testID="agent-mail-topic-when">
          <View style={{ padding: space.x3, gap: space.x2 }}>
            <WhenBox back={later.back} go={REMIND} clock={later.now} onPick={(until) => (shutWhen(), later.onPut(until))} onNotNow={shutWhen} />
          </View>
        </Popover>
      )}
    </View>
  );
}
