/**
 * The head of the Projects page while it is on one lead or area (`projectFocus.ts`): the way back, then the place's own
 * name, which is the switch to the others beside it. On a pointer the way back is the path ("Projects / CTO"); a phone
 * has its back button (the UI/UX guide, section 4: a page has no back button of its own on a desktop).
 */

import { Fragment, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { BackButton } from "../../../../design/components/BackButton";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { PageTitle } from "../../../../design/components/PageTitle";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { Text } from "../../../../design/components/Text";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { HolderFace } from "../../../orgApp/HolderFace";
import type { ProjectFocus } from "./useProjectFocus";

/** The holder's face beside the title. */
const TITLE_FACE = 34;

export function FocusHead({ focus, title, compact }: { focus: ProjectFocus; /** The page of all of them: "Projects". */ title: string; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const button = useRef<View>(null);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [focused, setFocused] = useState(false);
  const here = focus.trail.at(-1)!;
  const around = focus.trail.slice(0, -1);
  const ids = around.map((place) => place.id);
  const beside = around.at(-1)?.inside ?? focus.places;
  return (
    <View style={compact ? styles.headTouch : styles.head} testID="projects-focus-head">
      {compact ? (
        <BackButton to={around.at(-1)?.label ?? title} alone touch onPress={() => focus.open(ids)} testID="projects-focus-back" />
      ) : (
        <View style={styles.path} role="navigation" aria-label="Path" testID="projects-focus-path">
          <Step label={title} onPress={() => focus.open([])} />
          {around.map((place, at) => (
            <Fragment key={place.id}>
              <Text style={styles.slash}>/</Text>
              <Step label={place.label} onPress={() => focus.open(ids.slice(0, at + 1))} />
            </Fragment>
          ))}
          <Text style={styles.slash}>/</Text>
          <Text style={styles.here}>{here.label}</Text>
        </View>
      )}
      <Pressable
        ref={button}
        role="button"
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        accessibilityLabel={`${here.label}. Switch to another`}
        onPress={() => button.current?.measureInWindow((x, y, width, height) => setMenu({ x, y, width, height }))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed }) => [styles.title, pressed && styles.pressed]}
        testID="projects-focus-switch"
      >
        {here.position === null ? null : <HolderFace holder={focus.holderOf(here.position)} size={TITLE_FACE} />}
        <PageTitle compact={compact} level={2} style={styles.words}>
          {here.label}
        </PageTitle>
        <Icon name="chevronDown" size={16} />
        <FocusRing visible={focused} radius={radii.control} />
      </Pressable>
      {menu === null ? null : (
        <Menu
          anchor={menu}
          title="Switch to"
          items={beside.map((place) => ({ id: place.id, label: place.label, checked: place.id === here.id }))}
          onSelect={(id: string) => {
            setMenu(null);
            focus.open([...ids, id]);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
    </View>
  );
}

/** A step of the path that goes there. */
function Step({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      role="link"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      hitSlop={8}
      style={styles.step}
      testID="projects-focus-up"
    >
      <Text style={[styles.up, hovered && styles.here]}>{label}</Text>
      <FocusRing visible={focused} radius={radii.sm} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { gap: space.x2 },
    headTouch: { gap: space.x1 },
    path: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2 },
    step: { outlineStyle: "none" } as never,
    up: { fontSize: pointerType.ui, color: colors.muted },
    slash: { fontSize: pointerType.ui, color: colors.muted },
    here: { fontSize: pointerType.ui, color: colors.text },
    title: { flexDirection: "row", alignItems: "center", gap: space.x3, alignSelf: "flex-start", maxWidth: "100%", minHeight: 44, outlineStyle: "none" } as never,
    words: { flexShrink: 1 },
    pressed: { opacity: 0.7 },
  });
