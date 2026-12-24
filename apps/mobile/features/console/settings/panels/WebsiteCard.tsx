import { createContext, useState, type ReactNode } from "react";
import { Linking } from "react-native";
import type { WebsiteStateView } from "@context/shared";
import { FormError } from "../../../design/components/Input";
import { Switch } from "../../../design/components/Switch";
import { useCopy } from "../../../design/useCopy";
import { RowButton, RowButtons, RowDetail, RowNote, SettingsRow } from "../rows/SettingsRow";
import { consoleOrigin } from "../../files/shareOrigin";
import { useArming } from "../../useArming";
import { describeWebsiteFailure, websiteAddress, websiteWarning } from "../../website/website";
import { useWebsite, type WebsiteActions, type WebsiteCardView } from "../../website/useWebsite";

/**
 * Settings › Website: whether the website folder is published, and the switch.
 *
 * The card above the domain card. Off, it says where the site would open and
 * offers one button; on, it shows the address with Copy and Open, and a Turn
 * off at the foot. Both switches arm first and say what they do before they
 * do it, the same two-press pattern as removing a domain — there is no dialog
 * in this pane for one to look like.
 *
 * Who may press them is the server's answer (`canManage`): a member sees the
 * state and no control, absent rather than disabled, like every card here.
 */
export function WebsiteRows({ view, origin, domain }: { view: WebsiteCardView; origin: string; /** The domain's rows, between the address and the way in. */ domain?: ReactNode }) {
  const { state, actions } = view;
  if (view.failed) return <>
    <FormError headline="Couldn't load this workspace's website." next="Reload the page to try again." />
    {domain}
  </>;
  if (state === undefined) return <>
    <SettingsRow icon="globe" title="Website" value="Loading" />
    {domain}
  </>;
  return <LoadedRows state={state} actions={actions} address={websiteAddress(origin, state.handlePath)} domain={domain} />;
}

function LoadedRows({ state, actions, address, domain }: { state: WebsiteStateView; actions?: WebsiteActions; address: { url: string; short: string }; domain?: ReactNode }) {
  const on = state.state === "enabled";
  const copy = useCopy(address.url);
  const [failure, setFailure] = useState<string | undefined>();
  // Turning it on or off changes what anyone on the internet can open: said first, then pressed once more.
  const arming = useArming(async () => {
    setFailure(undefined);
    try {
      await (on ? actions?.disable() : actions?.enable());
    } catch (error) {
      setFailure(describeWebsiteFailure(error, !on));
    }
  });
  const working = arming.stage === "working";
  return (
    <>
      <SettingsRow
        icon="globe"
        title="Website"
        value={working ? (on ? "Turning off" : "Turning on") : on ? "Live" : "Off"}
        valueTestID="website-pill"
        control={
          actions === undefined ? null : <Switch value={on} disabled={working} onValueChange={arming.press} label="Website" testID="website-switch" />
        }
      />
      {arming.stage === "armed" ? (
        <RowDetail>
          <RowNote testID="website-warning">{websiteWarning(state, address.short)}</RowNote>
          <RowButtons>
            <RowButton
              label={on ? "Turn off" : "Turn on"}
              confirm={on}
              kind="primary"
              accessibilityLabel={on ? "Confirm turning off your website" : "Confirm turning on your website"}
              onPress={arming.press}
              testID="website-confirm"
            />
          </RowButtons>
        </RowDetail>
      ) : null}
      {failure !== undefined ? <FormError headline={failure} /> : null}
      <SettingsRow
        icon="link"
        title="Address"
        value={address.short}
        control={on ? <RowButton label={copy.label} accessibilityLabel="Copy your website's address" onPress={copy.copy} testID="website-copy" /> : null}
      />
      {domain}
      {on ? (
        <SettingsRow
          icon="out"
          title="Your site"
          control={
            <RowButton
              label="Open"
              accessibilityLabel="Open your website"
              onPress={() => void Linking.openURL(address.url).catch(() => undefined)}
              testID="website-open"
            />
          }
        />
      ) : null}
    </>
  );
}

/**
 * A fixed view in place of the subscription, for the browser fixture that
 * draws every state (`features/e2e/DomainFixture.tsx`). Nothing in the app
 * provides it.
 */
export const WebsiteViewOverride = createContext<WebsiteCardView | null>(null);

/** The rows as the Website section mounts it, subscribed to the server's view. */
export function LiveWebsiteRows({ workspaceId, domain }: { workspaceId: string | null; domain: ReactNode }) {
  const view = useWebsite(workspaceId);
  return <WebsiteRows view={view} origin={consoleOrigin()} domain={domain} />;
}

