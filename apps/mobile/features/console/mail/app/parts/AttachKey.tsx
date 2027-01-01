/** The key that adds pictures and files to a message. A browser's picker opens at once; the phone app asks where from first. */

import { useRef, useState } from "react";
import { Keyboard, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { measureAnchor } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { useMailLook } from "./look";
import { PICK_FROM, type PickSource } from "./pickFiles";

/**
 * Runs `then` once the keyboard is out of the way. A menu puts it away and the box drops with it, so where the key
 * was when it was pressed is not where the menu should open.
 */
function keyboardGone(then: () => void): void {
  if (!Keyboard.isVisible()) return then();
  const heard = Keyboard.addListener("keyboardDidHide", () => {
    heard.remove();
    requestAnimationFrame(then);
  });
  Keyboard.dismiss();
}

export function AttachKey({ side, disabled, onPick }: { side: number; disabled: boolean; onPick: (from: PickSource) => void }) {
  const look = useMailLook();
  const key = useRef<View>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const asks = PICK_FROM.length > 0;
  return (
    <View ref={key} style={{ flexShrink: 0, alignSelf: "flex-end" }}>
      <Button
        kind="icon"
        size={look.compact ? "lg" : "sm"}
        label="Attach pictures or files"
        disabled={disabled}
        {...(asks ? { hasPopup: "menu" as const, expanded: anchor !== null } : {})}
        onPress={() => (asks ? keyboardGone(() => measureAnchor(key.current, setAnchor)) : onPick("files"))}
        style={{ width: side, height: side }}
        icon={({ color }) => <Icon name="attach" size={look.icon} color={color} />}
        testID="agent-mail-attach"
      />
      {anchor === null ? null : <Menu<PickSource> items={[...PICK_FROM]} anchor={anchor} onSelect={onPick} onDismiss={() => setAnchor(null)} />}
    </View>
  );
}
