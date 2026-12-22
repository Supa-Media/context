import { useConvex, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { EditRow } from "../rows/EditRow";

/**
 * Name on Settings › Profile: the person's own name on their account, full name included (Dev2, 2026-11-25: a group
 * asked Tex for someone's last name, and the account held only the first name typed at sign-up, with no way to change
 * it). It is what people see beside a note and what Tex tells a group that asks; Tex changes it by text too.
 *
 * Absent where no backend is (the landing page's console, the demo), because `useQuery` throws without one.
 */
export function YourNameField() {
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined;
  if (convex === undefined) return null;
  return <YourNameFieldLive />;
}

function YourNameFieldLive() {
  const convex = useConvex();
  const mine = useQuery(api.functions.accountName.myName, {});
  if (mine === null) return null;
  return (
    <EditRow
      icon="person"
      title="Name"
      label="Your name"
      value={mine === undefined ? null : (mine.name ?? "")}
      empty="Your account needs a name."
      maxLength={80}
      buttonLabel="Change your name"
      onSave={(name) => convex.mutation(api.functions.accountName.setMyName, { name })}
      fieldTestID="profile-name"
    />
  );
}
