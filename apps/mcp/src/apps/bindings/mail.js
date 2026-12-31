// Apps whose folders hold mail of their own (`../folderMail.js`). The gateway and the workspace object both read it.
import { projectFolderMail } from "../../projects/folderMail.js";
import { folderMail } from "../folderMail.js";

export const appMail = folderMail([projectFolderMail]);
