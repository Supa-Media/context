import { useState } from "react";
import { RowButton, SettingsRow } from "../settings/rows/SettingsRow";
import { logoFor } from "../settings/rows/appLogos";
import { ClientRow } from "./ClientRow";
import { connectionCount, type ClientGroup } from "./grouped";

/**
 * One AI app, with its grants folded inside it.
 *
 * At rest the row says what somebody scanning the list needs: which app, what
 * it can do and when it was last used. Manage shows the individual grants,
 * each with its workspace and its own Remove, because cutting off one laptop
 * without cutting off the others is the only reason to look at a grant
 * individually.
 *
 * A group of one opens too rather than being drawn flat, and that is
 * deliberate: a list where some rows expand and others do not is a list a
 * person has to learn, and the row that does not expand is the one they press
 * hardest. Its detail is one row, which is honest.
 */
export function ClientGroupRow({ group }: { group: ClientGroup }) {
  const [open, setOpen] = useState(false);
  const logo = logoFor(group.name);
  // Said on the closed row too: a removal that is not getting through is what somebody would come back to check.
  const failing = group.clients.some((client) => client.removal === "failing") ? "couldn't remove one yet" : null;
  const facts = [failing, group.hasOthers ? "another member's" : null, group.clients.length > 1 ? connectionCount(group) : null, group.detail];

  return (
    <>
      <SettingsRow
        {...(logo === undefined ? { icon: "grid" as const } : { logo })}
        title={group.name}
        value={sentence(facts.filter(Boolean).join(" · "))}
        control={
          <RowButton
            label={open ? "Close" : "Manage"}
            expanded={open}
            onPress={() => setOpen((value) => !value)}
            accessibilityLabel={`${group.name}, ${connectionCount(group)} in ${group.contexts}. ${open ? "Hide" : "Show"} each connection.`}
            testID={`client-group-${group.name}`}
          />
        }
      />
      {open ? group.clients.map((client) => <ClientRow key={client.id} client={client} />) : null}
    </>
  );
}

function sentence(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}
