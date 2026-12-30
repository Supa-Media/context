/** What the console's own reads call of Projects (`FolderAppReads`). It loads with them, so nothing here draws. */
import { queryProjects } from "@context/projects/projectDirectory";
import type { FolderAppReads } from "@context/sdk/folder";
import { forgetAllIndexed, rememberNamed } from "./indexedLifecycles";
import { readBehindIndex } from "./readBehindIndex";

export const projectsReads: FolderAppReads = {
  readDirectory: (query, folder) => queryProjects(query, folder, "list"),
  index: {
    named: (source, etags) => {
      rememberNamed(source, etags);
      void readBehindIndex(source);
    },
    forget: () => forgetAllIndexed(),
  },
};
