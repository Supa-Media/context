/**
 * The head of the Projects page while it is on one lead or area (`PlacesPage`): the way back, then the place's own
 * name, which is the switch to the others beside it. On a pointer the way back is the path ("Projects / CTO"); a phone
 * has its back button (the UI/UX guide, section 4: a page has no back button of its own on a desktop).
 */

import { Fragment, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import {
  BackButton,
  FocusRing,
  Icon,
  Menu,
  PageTitle,
  pointerType,
  radii,
  space,
  Text,
  useThemedStyles,
  type Anchor,
  type Colors,
} from "@context/sdk/screens";
import type { FocusPlace } from "./logic/projectFocus";
import type { ProjectFocus } from "./logic/useProjectFocus";

/** The holder's face beside the title. */
const TITLE_FACE = 34;

export interface PlaceHeadProps {
  readonly focus: ProjectFocus;
  /** The page of all of them: "Projects". */
  readonly title: string;
  readonly compact: boolean;
}

export function PlaceHead({ focus, title, compact }: PlaceHeadProps) {
  const styles = useThemedStyles(makeStyles);
  const here = focus.trail.at(-1)!;
  const around = focus.trail.slice(0, -1);
  return (
    <View style={compact ? styles.headTouch : styles.head} testID="projects-focus-head">
      {compact ? (
        <BackButton to={around.at(-1)?.label ?? title} alone touch onPress={() => focus.open(idsOf(around))} testID="projects-focus-back" />
      ) : (
        <Path title={title} around={around} here={here} open={focus.open} />
      )}
      <Switcher focus={focus} around={around} here={here} compact={compact} />
    </View>
  );
}

const idsOf = (places: readonly FocusPlace[]) => places.map((place) => place.id);

function Path({ title, around, here, open }: { title: string; around: readonly FocusPlace[]; here: FocusPlace; open: ProjectFocus["open"] }) {
  const styles = useThemedStyles(makeStyles);
  const steps = [{ id: "", label: title }, ...around];
  return (
    <View style={styles.path} role="navigation" aria-label="Path" testID="projects-focus-path">
      {steps.map(({ id, label }, at) => (
        <Fragment key={id}>
          <Step label={label} onPress={() => open(idsOf(around.slice(0, at)))} />
          <Text style={styles.slash}>/</Text>
        </Fragment>
      ))}
      <Text style={styles.here}>{here.label}</Text>
    </View>
  );
}

/** The place's name, which opens the ones beside it. */
function Switcher({ focus, around, here, compact }: { focus: ProjectFocus; around: readonly FocusPlace[]; here: FocusPlace; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const button = useRef<View>(null);
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [focused, setFocused] = useState(false);
  const beside = around.at(-1)?.inside ?? focus.places;
  const { Face } = focus;
  return (
    <>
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
        {here.position === null || Face === undefined ? null : <Face holder={focus.holderOf(here.position)} size={TITLE_FACE} />}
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
          items={beside.map(({ id, label }) => ({ id, label, checked: id === here.id }))}
          onSelect={(id: string) => {
            setMenu(null);
            focus.open([...idsOf(around), id]);
          }}
          onDismiss={() => setMenu(null)}
        />
      )}
    </>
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
