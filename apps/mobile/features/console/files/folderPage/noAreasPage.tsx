/** `AreasPage.tsx` in a console built without the Areas app: the bots folder alone, since no folder is drawn as areas. */
import { BotsFolder, type BotsFolderProps } from "./bots/BotsFolder";
import { DelegateBar } from "../../organization/folder/DelegateBar";

export type AreasPageProps = Omit<BotsFolderProps, "seatBar"> & Readonly<Record<string, unknown>>;

export function AreasPage(props: AreasPageProps) {
  const seat = props.host?.seat;
  return <BotsFolder {...props} {...(seat === undefined ? {} : { seatBar: (at) => <DelegateBar io={seat} {...at} /> })} />;
}
