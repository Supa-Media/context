import type { ProjectDiagnosis } from "@context/projects/diagnoseProject";
import type { FolderItem } from "@context/sdk/folder";
import type { StepClock } from "./projectActivity";

/** A project's row, with what its own lifecycle says once that has been read (`useDerivedProjectItems`). */
export interface ProjectItem extends FolderItem {
  readonly projectWork?: { readonly clocks?: readonly StepClock[]; readonly stage: string; readonly diagnosis: ProjectDiagnosis };
}
