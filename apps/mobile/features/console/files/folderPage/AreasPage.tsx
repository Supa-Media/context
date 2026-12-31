/**
 * What a folder page draws for the Areas folder and for the bots folder beside it, with Organization's part of the bots
 * page handed in. None of the three needs another for this; only this file knows them all.
 */

import { AreasView, type AreasViewProps } from "./areas/AreasView";
import { BotsFolder, type BotsFolderProps } from "./bots/BotsFolder";
import { DelegateBar } from "./organization/DelegateBar";

export type AreasPageProps = Omit<AreasViewProps, "view"> & Omit<BotsFolderProps, "seatBar"> & { view: AreasViewProps["view"] | "bots" };

export function AreasPage({ view, folder, rootName, listings, directory, bot, complete, ...shared }: AreasPageProps) {
  if (view === "bots") {
    const seat = shared.host?.seat;
    return <BotsFolder {...shared} directory={directory} bot={bot} complete={complete} {...(seat === undefined ? {} : { seatBar: (at) => <DelegateBar io={seat} {...at} /> })} />;
  }
  return <AreasView {...shared} view={view} folder={folder} rootName={rootName} listings={listings} />;
}
