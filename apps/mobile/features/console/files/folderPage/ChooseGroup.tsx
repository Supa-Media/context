/**
 * "Choose group": the one control a word nobody has placed gets, drawn in
 * the heading of its No group yet group (List) or its column (Board), and on
 * its row in "Edit statuses…". It opens the folder's three groups; picking
 * one adds the word to the folder's list in that group, and the notes keep
 * their word.
 *
 * It is never a sentence above the page. A folder's words are its owner's
 * business, so the question sits on the thing it is about and nowhere else,
 * and somebody who may not change the list is not given it at all.
 */

import { useState } from "react";
import { View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { useColors } from "../../../design/theme";
import type { MenuItem } from "../menu";
import { GROUPS, GROUP_LABELS, type StatusGroup } from "./statuses";

type ChoiceId = `to:${StatusGroup}` | "edit";

export function ChooseGroup({
  word,
  onPlace,
  onEditList,
}: {
  word: string;
  onPlace: (word: string, group: StatusGroup) => void;
  /** "Rename or merge…", which opens the folder's statuses; null leaves it out. */
  onEditList: (() => void) | null;
}) {
  const colors = useColors();
  const trigger = useMenuAnchor();
  const [menu, setMenu] = useState<{ anchor?: Anchor } | null>(null);
  const items: MenuItem<ChoiceId>[] = [
    ...GROUPS.map((group) => ({ id: `to:${group}` as const, label: GROUP_LABELS[group] })),
    ...(onEditList === null ? [] : [{ id: "edit" as const, label: "Rename or merge…", separatorBefore: true }]),
  ];
  const open = () => {
    setMenu({});
    trigger.measure((anchor) => setMenu({ anchor }));
  };
  return (
    <View ref={trigger.ref} collapsable={false}>
      <Button
        label="Choose group"
        kind="quiet"
        size="sm"
        hasPopup="menu"
        onPress={open}
        accessibilityLabel={`Choose a group for ${word}`}
        trailing={<Icon name="chevronDown" size={12} color={colors.warnText} />}
        testID="folder-choose-group"
      />
      {menu === null ? null : (
        <Menu<ChoiceId>
          items={items}
          {...(menu.anchor === undefined ? {} : { anchor: menu.anchor })}
          title={`Put ${word} in`}
          onDismiss={() => setMenu(null)}
          onSelect={(id) => {
            setMenu(null);
            if (id === "edit") onEditList?.();
            else onPlace(word, id.slice("to:".length) as StatusGroup);
          }}
        />
      )}
    </View>
  );
}
