/**
 * What a folder page draws for the Areas folder and for the bots folder beside it, with Organization's parts of each
 * handed in. None of the three needs another for this; only this file knows them all.
 */

import { AreasView, type AreasViewProps } from "./areas/AreasView";
import { BotsFolder, type BotsFolderProps } from "../../appDoors/bots/page";
import type { AreaParts } from "./areas/areaParts";
import { DelegateBar } from "../../appDoors/organization/folder";
import { PanelOwnerRows, PanelRules } from "../../appDoors/organization/seatFields";
import { SeatDialog } from "../../appDoors/organization/seatFields";

export { WorkspaceAreas } from "./areas/app/WorkspaceAreas";

const PARTS: AreaParts = { Owner: PanelOwnerRows, Rules: PanelRules, SeatEditor: SeatDialog };

export type AreasPageProps = Omit<AreasViewProps, "view" | "parts"> & Omit<BotsFolderProps, "seatBar"> & { view: AreasViewProps["view"] | "bots" };

export function AreasPage({ view, folder, rootName, listings, directory, bot, complete, ...shared }: AreasPageProps) {
  if (view === "bots") {
    const seat = shared.host?.seat;
    return <BotsFolder {...shared} directory={directory} bot={bot} complete={complete} {...(seat === undefined ? {} : { seatBar: (at) => <DelegateBar io={seat} {...at} /> })} />;
  }
  return <AreasView {...shared} parts={PARTS} view={view} folder={folder} rootName={rootName} listings={listings} />;
}
