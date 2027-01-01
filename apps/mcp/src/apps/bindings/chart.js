// The app that keeps the org chart inside the workspace object (`../chart.js`). One at most: who decides and who is asked
// is read from it.
import { organizationChart } from "../../organization/object/chart.js";
export const chartBindings = {
  organization: organizationChart,
};
