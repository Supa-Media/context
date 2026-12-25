import { useCallback, useEffect, useRef, useState } from "react";
import { onReturnToApp } from "../../app/returnToApp";
import { readAlerts, turnOffAlerts, turnOnAlerts, type AskPhones, type Phone, type RowState } from "./phoneAlerts";

/** How soon a check that got no answer is made again, for as long as the page is open. */
export const CHECK_AGAIN_MS = 5_000;

/**
 * What the row says and does. It asks the iPhone and the gateway as the page opens and each time the person comes back
 * to the app, because the iPhone's own Settings can change the answer. Only the newest question's answer is shown.
 */
export function useAlertsRow(phone: Phone, ask: AskPhones | null) {
  const [state, setState] = useState<RowState>("checking");
  const turn = useRef(0);
  const pressed = useRef(false);

  const check = useCallback(async () => {
    if (ask === null || pressed.current) return;
    const mine = ++turn.current;
    const found = await readAlerts(phone, ask);
    if (mine === turn.current) setState(found);
  }, [ask, phone]);

  useEffect(() => {
    void check();
    const stop = onReturnToApp(() => void check());
    return () => {
      stop();
      turn.current++;
    };
  }, [check]);

  useEffect(() => {
    if (state !== "checking" || ask === null) return;
    const again = setInterval(() => void check(), CHECK_AGAIN_MS);
    return () => clearInterval(again);
  }, [ask, check, state]);

  const act = useCallback(
    async (during: RowState, work: typeof turnOnAlerts) => {
      if (ask === null || pressed.current) return;
      pressed.current = true;
      const mine = ++turn.current;
      setState(during);
      const done = await work(phone, ask);
      pressed.current = false;
      if (mine === turn.current) setState(done);
    },
    [ask, phone],
  );

  return {
    state,
    turnOn: useCallback(() => void act("turningOn", turnOnAlerts), [act]),
    turnOff: useCallback(() => void act("turningOff", turnOffAlerts), [act]),
  };
}
