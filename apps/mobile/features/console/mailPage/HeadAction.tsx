/** An action in Agent Mail's thread and comment heads (`MailThread.tsx`, `CommentItem.tsx`). */

import { Button } from "../../design/components/Button";
import { TextLink } from "../../design/components/TextLink";

/**
 * One of the head's actions. Wide, it is quiet words like the mock's side-panel bar ("Expand  New tab  Close"); on a
 * phone it keeps the shared Button, for a 44pt target under a thumb.
 */
export function HeadAction({ wide, label, onPress, testID, accessibilityLabel }: { wide: boolean; label: string; onPress: () => void; testID: string; accessibilityLabel?: string }) {
  const named = accessibilityLabel === undefined ? {} : { accessibilityLabel };
  return wide ? <TextLink tone="quiet" label={label} onPress={onPress} testID={testID} {...named} /> : <Button kind="quiet" size="md" label={label} onPress={onPress} testID={testID} {...named} />;
}
