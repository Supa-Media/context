/** An app's next action on a project, a holder's or a folder's, wherever the console shows one: nothing where the app is not installed or its notes can't be queried. */

import type { FolderAppItems } from "@context/sdk/folder";
import type { ComponentProps } from "react";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import { installedView, projectAppId, projectController } from "../../../plugins/appViews";
import type { FolderListSource } from "../../listBlock/model";
import { appItems } from "./appItems";

const checks = { [projectAppId]: { controller: appItems.Checks } };

type Props = Omit<ComponentProps<FolderAppItems["Checks"]>, "source"> & { source: FolderListSource | null | undefined };

export function AppChecks({ source, ...props }: Props) {
  const data = useOptionalConsoleData();
  const Checks = installedView(data?.contextPlugins, projectController, checks);
  if (!source?.queryNotes || !Checks) return null;
  return <Checks key={JSON.stringify([source.tabKey, props.project, props.folder, props.holder])} {...props} source={source} />;
}
