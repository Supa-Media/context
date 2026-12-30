import { trackButton } from "../../observability/client";
import type { ConsoleData } from "../types";

/** Settings' "Download everything": the whole workspace open now, as a zip. */
export function downloadEverything(data: ConsoleData): void {
  if (data.files.workspaceExport?.snapshot()?.state === "running") return data.files.workspaceExport.show();
  data.files.download("", "folder");
  trackButton("download_everything");
}
