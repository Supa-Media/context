/** A card's project lines, the same on the chart and in the phone's list: how many its holder has, which, and how many more. */
import { useRef } from "react";
import { Pressable, StyleSheet, type View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { priorityWord } from "../../files/folderPage/taskProps";
import { seatsHeldBy, type OrgHolder } from "../model";
import type { OrgProject } from "../orgProjects";
import type { OrgUi } from "../orgUi";
import { lineStyles } from "./cardParts";
import { INSET } from "./sizes";
import { useCardOrg } from "./still";

const ICON = 12;

/** A line opens the card it is on. The card says all of them to a screen reader and is the keyboard's one stop, so no line is a button of its own. */
interface LineProps {
  readonly onPress: () => void;
  readonly touch?: boolean;
}

/** How many projects a holder has, in two parts. One pile for all their positions, so it is said once, on the first of them. */
function projectWords(ui: Pick<OrgUi, "model" | "projects">, seat: string, holder: OrgHolder): { count: number; rest: string; whole: string } {
  const plain = (rest: string, whole = rest) => ({ count: 0, rest, whole });
  if (ui.projects.kind === "loading") return plain("", "Projects not read yet");
  if (ui.projects.kind === "failed") return plain("Projects couldn’t be read");
  const mine = ui.projects.of.get(holder.id) ?? [];
  if (mine.length === 0) return plain("No projects");
  const first = seatsHeldBy(ui.model, holder.id)[0];
  if (first !== undefined && first.id !== seat) return plain(`See ${first.title}`, `Projects are on ${first.title}`);
  const rest = `${mine.length === 1 ? "project" : "projects"}, ${mine.filter((each) => each.started).length} started`;
  return { count: mine.length, rest, whole: `${mine.length} ${rest}` };
}

/** The same for a screen reader. */
export const projectsSaid = (ui: Pick<OrgUi, "model" | "projects">, seat: string, holder: OrgHolder): string => projectWords(ui, seat, holder).whole;

export function ProjectsLine({ seat, holder, onPress, touch = false }: LineProps & { seat: string; holder: OrgHolder }) {
  const ui = useCardOrg();
  const styles = useThemedStyles(lineStyles);
  const colors = useColors();
  const { count, rest, whole } = projectWords(ui, seat, holder);
  const words = touch ? styles.touchWords : styles.words;
  const line = useRef<View | null>(null);
  useHoverTitle(line, whole);
  return (
    <Pressable ref={line} tabIndex={-1} onPress={onPress} style={[styles.sub, touch && styles.touch]} testID={`org-projects-${seat}`}>
      <Icon name="folder" size={ICON} color={colors.muted} />
      <Text numberOfLines={1} style={[words, styles.muted, styles.shrinks]}>
        {count === 0 ? null : <Text style={[words, styles.strong]}>{`${count} `}</Text>}
        {rest}
      </Text>
    </Pressable>
  );
}

/** One project by name. Its priority only where it matters, as the Projects page has it. */
export function ProjectLine({ project, onPress, touch = false }: LineProps & { project: OrgProject }) {
  const styles = useThemedStyles(lineStyles);
  const own = useThemedStyles(makeStyles);
  const words = touch ? styles.touchWords : styles.words;
  const line = useRef<View | null>(null);
  useHoverTitle(line, project.name);
  return (
    <Pressable ref={line} tabIndex={-1} onPress={onPress} style={[styles.sub, touch && styles.touch, touch ? own.underTouch : own.under]}>
      <Text numberOfLines={1} style={[words, styles.metric, own.name]}>{project.name}</Text>
      {project.priority === 0 || project.priority === 1 ? <Text style={[words, styles.muted]}>{priorityWord(project.priority)}</Text> : null}
    </Pressable>
  );
}

export function MoreLine({ count, onPress, touch = false }: LineProps & { count: number }) {
  const styles = useThemedStyles(lineStyles);
  const own = useThemedStyles(makeStyles);
  return (
    <Pressable tabIndex={-1} onPress={onPress} style={[styles.sub, touch && styles.touch, touch ? own.underTouch : own.under]}>
      <Text numberOfLines={1} style={[touch ? styles.touchWords : styles.words, styles.muted]}>{`${count} more`}</Text>
    </Pressable>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    // The names start where the count's words do, past its icon.
    under: { paddingLeft: INSET + (space.x1 + 2) * 2 + ICON },
    underTouch: { paddingLeft: space.x1 * 2 + 2 + ICON, paddingRight: space.x4 },
    name: { flex: 1 },
  });
