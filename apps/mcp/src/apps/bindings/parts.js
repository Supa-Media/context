// Apps with a part in one of Context's own tools (`../parts.js`): each name a function that tool calls when the app is here.
import * as areas from "../../areas/parts.js";
import * as organization from "../../organization/parts.js";
export const partBindings = {
  areas,
  organization,
};
