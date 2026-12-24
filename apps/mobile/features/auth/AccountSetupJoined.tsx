import { FlowButton, FlowNote, FlowPage } from "../flow/Flow";
import { JOINED_BODY, JOINED_TITLE } from "./phoneCheck";
import { useSwitchAccount } from "./useSwitchAccount";

/**
 * What sign-up says when the phone it was given already belonged to another
 * account, which this one has closed into (`phoneCheck.ts`). The person signs
 * in again to land there.
 */
export function AccountSetupJoined({ testID = "account-setup" }: { testID?: string } = {}) {
  const switchAccount = useSwitchAccount();
  return (
    <FlowPage
      title={JOINED_TITLE}
      testID={testID}
      foot={<FlowButton kind="primary" label="Sign in again" onPress={() => switchAccount("/")} testID={`${testID}-sign-in`} />}
    >
      <FlowNote>{JOINED_BODY}</FlowNote>
    </FlowPage>
  );
}
