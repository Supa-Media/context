/** The lifecycle diagnosis on a folder query (`packages/projects/diagnosisQuery.js`). */
import * as query from "../../../../packages/projects/diagnosisQuery.js";
import { isSealed } from "../apps/sealed.js";

export const projectDiagnosis = query.projectDiagnosis(isSealed);
