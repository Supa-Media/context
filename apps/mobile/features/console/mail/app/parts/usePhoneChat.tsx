/** An open chat's own ••• on a phone: what holding it in the list does, for whoever has not found that or can't hold. */

import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useMenuAnchor } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { space } from "../../../../design/tokens";
import { CapsuleKey, PhoneCapsule } from "../../../phoneShell/PhoneKeys";
import { rowSays } from "../data/rowSays";
import type { QuietActs } from "../data/quiet";
import type { ChatRow, MailParty, PeopleMap } from "../data/types";
import { ChatMenu } from "./ChatActs";
import { useListActs } from "./useListActs";

/** The chat's row where it is held; else what is known of it, so it can still be pinned. `last_at` is "" where no mail in it is known. */
export const rowFor = (chat: string, parties: readonly MailParty[], rows: readonly ChatRow[], last_at = ""): ChatRow =>
  rows.find((each) => each.chat === chat) ?? { chat, with: [...parties], section: "others", last_at, waiting_on_you: false, unread: true };

/** `row` is the open chat's, or null where none is or this is not a phone's tabs. */
export function usePhoneChat(row: ChatRow | null, listed: { pins: readonly ChatRow[]; people: PeopleMap; onPin: (row: ChatRow, on: boolean, section?: string) => Promise<string | null>; quiet: QuietActs }): { more: ReactNode; foot: ReactNode } {
  const { menuOf, foot, hush } = useListActs({ ...listed, touch: true });
  const trigger = useMenuAnchor();
  const [menu, setMenu] = useState<Anchor | null>(null);
  const chat = row?.chat ?? null;
  useEffect(hush, [chat, hush]);
  if (row === null) return { more: null, foot: null };
  const { onPin, ...can } = menuOf(row);
  const close = () => setMenu(null);
  return {
    more: (
      <View ref={trigger.ref}>
        <CapsuleKey icon="more" label={`More for ${rowSays(row, listed.people, false).name}`} expanded={menu !== null} onPress={() => trigger.measure(setMenu)} testID="agent-mail-chat-more" />
        {menu === null ? null : <ChatMenu anchor={menu} byKey={false} {...can} onPin={() => (close(), onPin(false))} onDone={close} onDismiss={close} />}
      </View>
    ),
    foot: foot({ style: SAID }),
  };
}

/** The same key where it stands alone, in the bar over someone's details. */
export const LoneMore = ({ children }: { children: ReactNode }) => (children === null ? null : <PhoneCapsule>{children}</PhoneCapsule>);

const SAID = { alignSelf: "center", paddingHorizontal: space.x4, paddingVertical: space.x2 } as const;
