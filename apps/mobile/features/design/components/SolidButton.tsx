/**
 * One solid button a view (UI guide, section 3). Inside a `OneSolid`, an editor's own Save is the solid one while the
 * editor is open: the view's standing action (Chat, Copy setup prompt) goes quiet, and of two open editors the newest
 * is solid. Outside one, both are plain primary buttons.
 */

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "./Button";

type Props = Omit<ComponentProps<typeof Button>, "kind" | "variant">;

const OneSolidContext = createContext<{ readonly open: readonly string[]; readonly hold: (id: string) => () => void } | null>(null);

export function OneSolid({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<readonly string[]>([]);
  const hold = useCallback((id: string) => {
    setOpen((was) => [...was, id]);
    return () => setOpen((was) => was.filter((each) => each !== id));
  }, []);
  const value = useMemo(() => ({ open, hold }), [open, hold]);
  return <OneSolidContext.Provider value={value}>{children}</OneSolidContext.Provider>;
}

/** The action of something opened, such as an editor's Save: solid from when it is drawn until it goes. */
export function SolidButton(props: Props) {
  const view = useContext(OneSolidContext);
  const id = useId();
  const hold = view?.hold;
  useEffect(() => hold?.(id), [hold, id]);
  const covered = view !== null && view.open.includes(id) && view.open[view.open.length - 1] !== id;
  return <Button {...(props as ComponentProps<typeof Button>)} kind={covered ? "quiet" : "primary"} />;
}

/** The view's own action, always there: solid until something opened has its own, or `quiet` says something else is. */
export function StandingButton({ quiet = false, ...props }: Props & { quiet?: boolean }) {
  const view = useContext(OneSolidContext);
  return <Button {...(props as ComponentProps<typeof Button>)} kind={quiet || (view !== null && view.open.length > 0) ? "quiet" : "primary"} />;
}
