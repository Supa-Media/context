/**
 * While a one sign-in screen is still asking something after the session exists (the name, or Google's
 * emailed proof), the `(auth)` layout must not bounce the person on the moment they are signed in: the
 * screen lands them itself when it is done. Counted, so two mounted screens cannot release each other.
 */
let holds = 0;

export function holdAuthBounce(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
}

export function authBounceHeld(): boolean {
  return holds > 0;
}
