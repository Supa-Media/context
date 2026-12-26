import { useEffect, useReducer } from "react";
import { apiDirectoryHere, loadApiDirectory } from "./apiHostSuggest";

/** Has the whole API directory fetched while a form that suggests from it is open, and draws the form again once it is here. */
export function useApiDirectory(load: () => Promise<void> = loadApiDirectory): void {
  const [, arrived] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (apiDirectoryHere()) return;
    let open = true;
    load().then(
      () => {
        if (open) arrived();
      },
      () => {
        // Suggestions only save typing: without the directory the hand-picked APIs are still offered.
      },
    );
    return () => {
      open = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once, when the form opens
  }, []);
}
