import { createContext, useContext, useEffect } from "react";

/**
 * A page inside a settings section (Check-in times, inside Tex's) borrows the
 * bar's one back control while it is drawn, so no screen ever shows two
 * (`docs/design/ui-guide/4-layout-and-panels.md`, Settings). `SettingsOverlay`
 * holds it; outside the overlay there is no bar and nothing to borrow.
 */
export interface SettingsBack {
  label: string;
  onBack: () => void;
}

export const SettingsBackContext = createContext<((back: SettingsBack | null) => void) | null>(null);

/** Points the bar's back control at `onBack` for as long as the caller is drawn. `onBack` must keep its identity. */
export function useSettingsBack(label: string, onBack: () => void) {
  const put = useContext(SettingsBackContext);
  useEffect(() => {
    if (put === null) return;
    put({ label, onBack });
    return () => put(null);
  }, [put, label, onBack]);
}
