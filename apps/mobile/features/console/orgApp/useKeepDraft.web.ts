import { useEffect } from "react";

/** Asks before a reload or a closed tab throws away changes that are not published, as an unsaved note does. */
export function useKeepDraft(waiting: boolean): void {
  useEffect(() => {
    if (!waiting || typeof window === "undefined") return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting]);
}
