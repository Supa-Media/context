import { space } from "../../../design/tokens";
import { View } from "react-native";
import { FolderPage } from "../../files/folderPage/FolderPageEntry";
import { botsFolder } from "../../files/folderPage/cards";
import type { FolderPageHost } from "../../files/folderPage/useFolderPage";
import { areasFolderNow } from "../../files/jobIcons/jobFoldersNow";
import type { FileEntry } from "../../files/types";

const NO_ROWS: readonly FileEntry[] = [];

/**
 * A bot in the office's side panel is the Bots page's own panel (Dev2, Dec 16: "use the same panel as the bots page"):
 * the bot's folder page, drawn bare (`FolderPage` `bare`), which is its panel and nothing else. Its status,
 * helpers, files and settings all come with it (the one bot panel, `agentMail/parts/BotDetails.tsx`), and every change it makes
 * is the one the Bots page makes.
 *
 * Its own close goes back to the Bots folder; here it closes the side panel and the office stays.
 */
export function OrgBotPanel({ host, folder, onSelect, onClose }: { host: FolderPageHost; folder: string; onSelect: (path: string) => void; onClose: () => void }) {
  const home = botsFolder(areasFolderNow());
  return (
    <View style={{ flex: 1, minHeight: 0, padding: space.x4 }} testID="org-bot-panel">
      <FolderPage
        folder={folder}
        rows={NO_ROWS}
        host={host}
        fallbackTitle=""
        compact
        rule={null}
        files={null}
        onSelect={(path) => (path === home || path === folder ? onClose() : onSelect(path))}
        bare
      />
    </View>
  );
}
