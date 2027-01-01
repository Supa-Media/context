/** The Later key of a topic's row, or of the bar over several picked: the clock, and its menu of times. */

import { useState } from "react";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { anchorFromEvent } from "../../../../design/components/menuAnchor";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { laterItems, untilOf, type LaterItem } from "./LaterMenu";
import { useMailLook } from "./look";

export interface LaterKeyProps {
  /** What it puts off, by name, on a row; null on the bar, where the key has its word. */
  subject: string | null;
  /** It is put off already, so the menu offers to bring it back. */
  off: boolean;
  now: () => number;
  /** Put off until then, or with null brought back. */
  onPut: (until: number | null) => void;
  /** Pick a time of one's own. */
  onWhen: () => void;
  /** The menu opened or closed, so a row keeps its keys while it is open. */
  onOpen?: (open: boolean) => void;
  testID: string;
}

export function LaterKey({ subject, off, now, onPut, onWhen, onOpen, testID }: LaterKeyProps) {
  const look = useMailLook();
  const [menu, setMenu] = useState<{ anchor: Anchor | undefined } | null>(null);
  const show = (next: typeof menu) => {
    setMenu(next);
    onOpen?.(next !== null);
  };
  const said = subject === null ? "Later" : `Remind me later: ${subject}`;
  return (
    <>
      <Button
        kind={subject === null ? "quiet" : "icon"}
        size="sm"
        label={subject === null ? "Later" : said}
        tip={subject === null ? "Later" : "Remind me later"}
        hasPopup="menu"
        expanded={menu !== null}
        onPress={(event) => show({ anchor: anchorFromEvent(event) })}
        icon={({ color }) => <Icon name="clock" size={look.icon} color={color} />}
        style={{ alignSelf: "center" }}
        testID={testID}
      />
      {menu === null ? null : <Menu<LaterItem> items={laterItems(off, now())} anchor={menu.anchor} onSelect={(pick) => (pick === "custom" ? onWhen() : onPut(untilOf(pick, now())))} onDismiss={() => show(null)} />}
    </>
  );
}
