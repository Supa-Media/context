import { projectsPresentation } from "@context/projects/presentation";
import { registerUI, type Binding } from "@context/sdk/ui";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";

// Only shipped presentations can register views. Components stay in their
// existing chunks and are bound by the host that draws each surface.
export const appViews = registerUI([projectsPresentation]);
export const projectAppId = projectsPresentation.id;
export const projectList = appViews.folder("projects");
export const projectController = appViews.surface(projectAppId, "controller");

export function installedView<T>(
  plugins: ContextPluginsView | undefined,
  binding: Binding | undefined,
  renderers: Readonly<Record<string, Readonly<Record<string, T>>>>,
): T | undefined {
  if (!binding || !appInstalled(plugins, binding.app) || !Object.hasOwn(renderers, binding.app)) return undefined;
  const views = renderers[binding.app];
  return Object.hasOwn(views, binding.view) ? views[binding.view] : undefined;
}
