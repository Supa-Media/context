/** `areaPieces.ts` in a console built without the Areas app: each piece draws nothing (`scripts/without-app.mjs`). */
import type { Headline } from "../console/files/data/headline";

// Each takes whatever the app's own piece would.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nothing = (_props: any) => null;
export const AreaMailFixture = nothing;
export const AreaRoutinesFixture = nothing;
export const AreasAppFixture = nothing;
export const drawRebuiltAreas = (_on: boolean) => {};
export const AddArea = nothing;
export const MetricPicker = nothing;
export const MetricPickerFixture = nothing;
export const PanelMail = nothing;
export const RoutineEditor = nothing;
export const headlineOf = (..._line: unknown[]): Headline | null => null;
export const areaName = (folder: string, _names: ReadonlyMap<string, string>) => folder;
export const areaTitles = (_root: string, _notes: readonly unknown[]) => (_path: string): string | null => null;
