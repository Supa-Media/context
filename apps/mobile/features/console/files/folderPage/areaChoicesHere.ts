/** The areas a project can serve, as the Areas app reads them for a project's page and the Projects List; null with no Areas app. */

import { useAreaChoices } from "./areas/useAreaChoices";
import type { UseAreaChoices } from "./areaReads";

export const USE_AREA_CHOICES: UseAreaChoices | null = useAreaChoices;
