/**
 * The Areas app's read ahead of its folder, or null with no Areas app. Apart from `areaChoicesHere.ts`, whose hook brings
 * the folder page's own loader: this one is loaded as Context opens.
 */

import { preloadAreas } from "./areas/preloadAreas";
import type { PreloadAreas } from "./areaReads";

export const PRELOAD_AREAS: PreloadAreas | null = preloadAreas;
