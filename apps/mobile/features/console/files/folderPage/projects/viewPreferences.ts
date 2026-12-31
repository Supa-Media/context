/** What each viewer last chose on the Projects page, kept on this device for their workspace and folder. */
import { projectPreferences } from "@context/projects/preferences";

export { DEFAULT_PROJECTS_LOOK, type ProjectsLook } from "@context/projects/preferences";

const { look, focus } = projectPreferences(() => globalThis.localStorage);

export const rememberedProjectsLook = look.read;
export const rememberProjectsLook = look.write;
export const rememberedFocus = focus.read;
export const rememberFocus = focus.write;

export function forgetProjectViews(): void {
  look.clearMemory();
  focus.clearMemory();
}
