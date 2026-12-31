import { PRIVACY_KEY } from "../functions/lib/privacy";
import { renderPrivacyManifest } from "./seededRules.helpers";

export function seedNotes(seed: (key: string, body: string) => void, count: number) {
  seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  seed("index.md", "# Context\n");
  seed("2-areas/README.md", "# Areas\n");
  for (let n = 0; n < count; n += 1) seed(`1-projects/note-${n}.md`, `# Note ${n}\n\nWe are hiring two engineers.\n`);
}
