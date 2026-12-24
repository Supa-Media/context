import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { useColors, useScheme } from "../../../../design/theme";
import { darkMapColors, lightMapColors } from "../../../../design/tokens/colors";
import { AgentIdentityFace } from "../../../faces/AgentIdentityFace";
import { PersonFace } from "../../../faces/PersonFace";
import { agentPaint } from "../agentKind";
import { radii } from "../../../../design/tokens/radii";

/**
 * Who, as the map draws them: a person is their face (`PersonFace` — a photo,
 * their emoji, or a brush drawing), an agent is its bot's own picture or its
 * person's face (`ActorFace`), and the texting assistant is a round teal badge
 * with a speech bubble (`agentKind.ts`). `AgentFace` alone, a robot tinted by
 * which AI it is, is for lists of connected apps (the vault), not attribution. The same shapes and tints the canvas draws,
 * so a line in the feed and a face on the map read as the same one.
 */
export function ActorFace({ kind, name, bot, size }: { kind: "person" | "agent"; name: string; bot?: string | null; size: number }) {
  if (kind === "person") return <PersonFace name={name} size={size} />;
  // Tex keeps its own badge; every other agent is its bot's own picture or its person's face, never a robot tinted
  // by the app it runs in (Seyi, 2026-12-03; `faces/AgentIdentityFace.tsx`).
  if (agentPaint(name, lightMapColors).shape === "bubble") return <AgentFace name={name} size={size} />;
  return <AgentIdentityFace name={name} bot={bot} size={size} />;
}

export function AgentFace({ name, size }: { name: string; size: number }) {
  const map = useScheme() === "dark" ? darkMapColors : lightMapColors;
  const paint = agentPaint(name, map);
  if (paint.shape === "bubble") {
    return (
      <View
        aria-hidden
        style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor: paint.tint }]}
        testID="context-face"
      >
        <Icon name="chat" size={Math.round(size * 0.6)} color={paint.glyph} />
      </View>
    );
  }
  return (
    <View
      aria-hidden
      style={[styles.robot, { width: size, height: size, borderRadius: Math.round(size * 0.27), backgroundColor: paint.tint }]}
      testID="robot-face"
    >
      <Icon name="robot" size={Math.round(size * 0.66)} color={paint.glyph} />
    </View>
  );
}

/**
 * Everybody working now, faces then robots, each pressable to follow them on
 * the map. Capped, with how many more after.
 */
export function FacePile({
  actors,
  size = 26,
  max = 10,
  following,
  onFollow,
}: {
  actors: ReadonlyArray<{ id: string; kind: "person" | "agent"; name: string }>;
  size?: number;
  max?: number;
  following?: string | null;
  onFollow?: (id: string) => void;
}) {
  const colors = useColors();
  const seen = new Set<string>();
  const unique = actors.filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)));
  const ordered = [...unique.filter((a) => a.kind === "person"), ...unique.filter((a) => a.kind === "agent")];
  const shown = ordered.slice(0, max);
  return (
    <View style={styles.pile} testID="map-face-pile">
      {shown.map((a) => (
        <Pressable
          key={a.id}
          onPress={onFollow === undefined ? undefined : () => onFollow(a.id)}
          disabled={onFollow === undefined}
          accessibilityRole="button"
          accessibilityLabel={following === a.id ? `Stop following ${a.name}` : `Follow ${a.name}`}
          style={[styles.pileItem, following === a.id && { borderColor: colors.accent }]}
        >
          <ActorFace kind={a.kind} name={a.name} size={size} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  robot: { alignItems: "center", justifyContent: "center", flexShrink: 0 },
  badge: { alignItems: "center", justifyContent: "center", flexShrink: 0 },
  pile: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 },
  pileItem: { borderRadius: radii.pill, borderWidth: 2, borderColor: "transparent" },
});
