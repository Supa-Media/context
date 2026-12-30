import { Sharing } from "./sharing";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { SwitcherMenu as Account } from "@app/console/SwitcherMenu";
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@app/console/settings/rows/SettingsRow";
import { Button } from "@app/design/components/Button";
import { FieldBox } from "@app/design/components/FieldBox";
import { Text } from "@app/design/components/Text";
import { useColors } from "@app/design/theme";

export const Device = createContext(null);
export const Notes = createContext(null);

export function SwitcherMenu(props) {
  const device = useContext(Device);
  if (!device) return <Account {...props} />;
  const { contexts, switchTo, open, owner } = device;
  return (
    <Account
      {...props}
      data={{ ...props.data, contexts }}
      onOpenContext={switchTo}
      onOpenSettings={() => open("settings")}
      onNewWorkspace={owner ? () => open("new") : undefined}
    />
  );
}

export function MeetingsTab() {
  const { send, select } = useContext(Notes);
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    send({ op: "query", properties: { type: "meeting" } }).then(
      (items) => {
        if (live) setRows(items);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [send]);
  return (
    <section className="local-meetings" data-testid="local-meetings">
      <SettingsGroup title="Meeting notes">
        {failed ? (
          <Text>Couldn’t load meeting notes.</Text>
        ) : rows === null ? (
          <Text>Loading…</Text>
        ) : rows.length === 0 ? (
          <Text>
            Notes with the property “type” set to “meeting” appear here.
          </Text>
        ) : (
          rows.map((row) => (
            <SettingsRow
              key={row.id}
              title={row.name.replace(/\.md$/i, "")}
              onPress={() => select(row.path)}
            />
          ))
        )}
      </SettingsGroup>
    </section>
  );
}

export function DevicePage({
  page,
  ws,
  close,
  create,
  access,
  code,
  hide,
  error,
  desktop,
  nativeDevice,
  request,
}) {
  const dialog = useRef(null);
  const colors = useColors();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (importing) => {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      await create(name, importing);
    } finally {
      setBusy(false);
    }
  };
  const adding = page === "new";
  const title = adding ? "New workspace" : "Settings";
  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className="device-page"
      style={{ background: colors.surface, color: colors.text }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close?.();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <SettingsPage
        title={title}
        back={
          close && !busy
            ? { to: "Notes", onPress: close, testID: "device-back" }
            : undefined
        }
      >
        {adding ? (
          <form
            className="device-create"
            onSubmit={(e) => {
              e.preventDefault();
              submit(false);
            }}
          >
            {nativeDevice && (
              <Text>
                Work offline on this Mac. Keep a separate backup. If you share
                notes, others can read them only while this Mac is awake,
                online, and running Context with this window open.
              </Text>
            )}
            <FieldBox
              label="Workspace name"
              accessibilityLabel="Workspace name"
              value={name}
              onChangeText={setName}
              maxLength={48}
              autoFocus
            />
            <Button
              label="Create on this device"
              onPress={() => submit(false)}
              disabled={busy || !name.trim()}
            />
            {nativeDevice && (
              <Button
                label="Import a local copy…"
                kind="quiet"
                disabled={busy || !name.trim()}
                onPress={() => submit(true)}
              />
            )}
            {busy && <Text>Preparing workspace…</Text>}
          </form>
        ) : (
          <>
            <SettingsGroup title={ws.name}>
              <SettingsRow title="Storage" value="This device only" />
              <SettingsRow
                title="Access"
                value={ws.editable ? "Editable" : "Read-only"}
              />
              {ws.canShare && (
                <SettingsRow
                  title={ws.online ? "Turn off access" : "Enable test reader"}
                  onPress={access}
                />
              )}
            </SettingsGroup>
            {nativeDevice && request && (
              <Sharing key={ws.id} ws={ws} request={request} />
            )}
            {code && (
              <SettingsGroup title="Reader code">
                <Text>
                  Anyone with this code on this computer can read this entire
                  workspace.
                </Text>
                <input aria-label="Reader code" readOnly value={code} />
                <SettingsRow title="Hide code" onPress={hide} />
              </SettingsGroup>
            )}
            {!desktop && (
              <SettingsRow title="Lock" onPress={() => location.reload()} />
            )}
          </>
        )}
        {error && <div role="alert">{error}</div>}
      </SettingsPage>
    </dialog>
  );
}
