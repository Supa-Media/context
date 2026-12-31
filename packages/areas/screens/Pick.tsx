/** One of a few, picked from the menu under a button that says the one picked. */
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, Icon, Menu, type Anchor } from "@context/sdk/screens";

export interface Choice {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

/** Under a finger a value is as large as a row's name. */
export const valueType = (compact: boolean) => (compact ? "treeTouch" : "rowTitle");

export function Pick({ label, says, choices, picked, compact, besideField = false, onPick, testID }: { label: string; says: string; choices: readonly Choice[]; picked: string | null; compact: boolean; /** Drawn as tall as the field it shares a row with. */ besideField?: boolean; onPick: (id: string) => void; testID: string }) {
  const [from, setFrom] = useState<Anchor | null>(null);
  const button = useRef<View>(null);
  return (
    <>
      <View ref={button} collapsable={false}>
        <Button
          label={says}
          kind="quiet"
          size={compact ? "lg" : besideField ? "md" : "sm"}
          {...(besideField ? { style: styles.filling } : {})}
          trailing={<Icon name="chevronDown" size={12} />}
          accessibilityLabel={`${label}: ${says}`}
          hasPopup="menu"
          expanded={from !== null}
          onPress={() => button.current?.measureInWindow((x, y, width, height) => setFrom({ x, y, width, height }))}
          testID={testID}
        />
      </View>
      {from === null ? null : (
        <Menu
          title={label}
          anchor={from}
          items={choices.map((choice) => ({ ...choice, checked: choice.id === picked, testID: `${testID}-${choice.id.toLowerCase().replace(/ /g, "-") || "none"}` }))}
          onSelect={(id) => {
            setFrom(null);
            onPick(id);
          }}
          onDismiss={() => setFrom(null)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({ filling: { height: "auto", flexGrow: 1 } });
