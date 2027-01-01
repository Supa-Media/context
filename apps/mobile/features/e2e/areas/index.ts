/** The Areas app's pieces that these fixtures, and the shared tests of forms and charts, draw. */
export { AreaMailFixture } from "./AreaMailFixture";
export { AreaRoutinesFixture } from "./AreaRoutinesFixture";
export { AreasAppFixture } from "./AreasAppFixture";
export { AddArea } from "../../console/files/folderPage/areas/AreasView";
export { MetricPicker } from "../../console/files/folderPage/areas/MetricPicker";
export { MetricPickerFixture } from "./MetricPickerFixture";
export { PanelMail } from "../../console/files/folderPage/areas/PanelMail";
export { RoutineEditor } from "../../console/files/folderPage/areas/RoutineEditor";
export { headlineOf } from "../../console/files/folderPage/areas/headline";
export { areaName, areaTitles } from "../../console/files/folderPage/areas/useAreaChoices";
import { rebuiltAreas } from "../../console/files/folderPage/areas/rebuiltSwitch";

/** Which version of the list and the chart a fixture draws, whatever the switch says. */
export const drawRebuiltAreas = (on: boolean) => {
  rebuiltAreas.forced = on;
};
