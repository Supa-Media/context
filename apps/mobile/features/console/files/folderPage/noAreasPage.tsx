/** `AreasPage.tsx` in a console built without the Areas app: the bots folder alone, since no folder is drawn as areas. */
import { BotsFolder, type BotsFolderProps } from "../../appDoors/bots/page";
import { DelegateBar } from "../../appDoors/organization/folder";
import type { FolderPageHost } from "./useFolderPage";

export function WorkspaceAreas(): null {
  return null;
}

/** The console's own host: the seat bar is the console's to draw, so Bots never hears of it. */
export type AreasPageProps = Omit<BotsFolderProps, "seatBar" | "host"> & { host?: FolderPageHost | undefined } & Readonly<Record<string, unknown>>;

export function AreasPage(props: AreasPageProps) {
  const seat = props.host?.seat;
  return <BotsFolder {...props} {...(seat === undefined ? {} : { seatBar: (at) => <DelegateBar io={seat} {...at} /> })} />;
}
