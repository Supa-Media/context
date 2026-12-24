import { useEffect } from "react";
import { asideUnfolded } from "../../app/appFrame/useFrameController";
import { useFrame } from "../../app/AppFrame";
import { opensFromDevice } from "../../offline/opensFromDevice";
import { mayPicture, type OnScreen } from "./lastLook";

/** On `<html>`, where the app looks for it (`MAY_KEEP` in `picture.rs`). */
export const ATTRIBUTE = "data-last-look";

/** A new number for each yes: the app compares it on both sides of a picture, so a no in between is seen. */
let yeses = 0;

/** Tells the desktop app whether it may keep a picture of what is drawn now. Nothing in a browser. */
export function useLastLook(screen: Omit<OnScreen, "aside">): void {
  const frame = useFrame();
  const yes = opensFromDevice() && mayPicture({ ...screen, aside: asideUnfolded(frame.state) });
  useEffect(() => {
    if (!yes) return;
    document.documentElement.setAttribute(ATTRIBUTE, String((yeses += 1)));
    return () => document.documentElement.removeAttribute(ATTRIBUTE);
  }, [yes]);
}
