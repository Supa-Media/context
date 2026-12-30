import { trackButton } from "../../observability/client";
import type { ConsoleData } from "../types";

export function downloadEverything(data: ConsoleData, images = false): void {
  const job = images ? data.files.imageExport : data.files.workspaceExport;
  if (job?.snapshot()?.state === "running") return job.show();
  if (images) data.files.download("", "folder", "images");
  else data.files.download("", "folder");
  trackButton(images ? "download" : "download_everything");
}
