import { useEffect, useState } from "react";
import { Dialog, DialogActions } from "../design/components/Dialog";
import { Button } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { useFlagOrDefaultWhereConnected } from "../flags/useFlag";
import { clearRefusedNotice, onQueueChange, refusedNotice } from "./queue";
import { openFeedback } from "./request";

/** Off switch for this notice alone. Accounts are kept apart and refused reports are deleted either way. */
export const REFUSED_NOTICE_FLAG = "app.feedback-refused-notice";

/**
 * Tells the writer, and only the writer, that Context refused waiting reports
 * sent in the background. The refused reports were already deleted from the
 * device; this says so and offers a new report. The count lives under the
 * writer's account (`queue.ts`), so the next person who signs in sees nothing.
 *
 * Closing the dialog, or either button, clears the count.
 */
export function RefusedNotice() {
  const [count, setCount] = useState(0);
  const on = useFlagOrDefaultWhereConnected(REFUSED_NOTICE_FLAG);

  useEffect(() => {
    let live = true;
    const read = () => {
      refusedNotice().then(
        (n) => live && setCount(n),
        () => live && setCount(0),
      );
    };
    read();
    const stop = onQueueChange(read);
    return () => {
      live = false;
      stop();
    };
  }, []);

  if (!on || count === 0) return null;

  const done = () => {
    setCount(0);
    void clearRefusedNotice();
  };

  return (
    <RefusedDialog
      count={count}
      onDone={done}
      onSend={() => {
        done();
        openFeedback("menu");
      }}
    />
  );
}

/** The dialog alone, so the screen fixture can draw it without a stored count. */
export function RefusedDialog({ count, onDone, onSend }: { count: number; onDone: () => void; onSend: () => void }) {
  return (
    <Dialog
      title={count === 1 ? "Couldn't send your feedback report" : `Couldn't send ${count} feedback reports`}
      onClose={onDone}
      testID="feedback-refused"
    >
      <Text variant="paneSub">
        {count === 1
          ? "Context couldn't accept it, so it was deleted from this device. You can write a new one."
          : "Context couldn't accept them, so they were deleted from this device. You can write a new one."}
      </Text>
      <DialogActions>
        <Button label="Done" variant="dialog" onPress={onDone} testID="feedback-refused-done" />
        <Button label="Send feedback" variant="dialogPrimary" onPress={onSend} testID="feedback-refused-send" />
      </DialogActions>
    </Dialog>
  );
}
