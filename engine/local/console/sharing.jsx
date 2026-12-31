// The local window only. All remote requests and credentials stay in Rust.
import { useEffect, useState, useRef } from "react";
import {
  SettingsRow,
  RowButton,
  RowButtons,
  SettingsGroup,
} from "@app/console/settings/rows/SettingsRow";
import { Button } from "@app/design/components/Button";
import { Text } from "@app/design/components/Text";
import { FieldBox } from "@app/design/components/FieldBox";

const availability =
  "Others have access only while this Mac is awake, online, and running Context. Closing the local window stops sharing.";
const stateNames = {
  connecting: "Connecting…",
  offline: "Offline. Trying to reconnect…",
  online: "Sharing",
  stopped: "Sharing stopped. Check your connection and try again.",
};
export function Sharing({ request, ws }) {
  const [status, setStatus] = useState(null);
  const [data, setData] = useState(null);
  const [team, setTeam] = useState(null);
  const [editable, setEditable] = useState(false);
  const [mcp, setMcp] = useState(false);
  const [reader, setReader] = useState(null);
  const [roots, setRoots] = useState([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState("");
  const epoch = useRef(0);
  const id = ws.id;
  const live = status?.workspace;
  useEffect(() => {
    let current = true;
    const poll = async () => {
      const turn = epoch.current;
      try {
        const next = await request("shareStatus", { id });
        if (current && turn === epoch.current)
          setStatus((prev) =>
            prev?.state === "stopped" && next.state === "off" ? prev : next,
          );
      } catch {
        if (current && turn === epoch.current)
          fail(
            "Couldn’t check access. Close the local window to stop sharing.",
          );
      }
    };
    void poll();
    const timer = setInterval(poll, 3000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [id, request]);
  async function run(action) {
    if (busy) return;
    setBusy(true);
    fail("");
    epoch.current++;
    try {
      await action();
    } catch (e) {
      fail(
        e.status === 401
          ? "Connect your Mac to Context in the main window, then try again."
          : e.status === 403
            ? "Check your workspace permissions and try again."
            : "Couldn’t change access. Check your connection and try again.",
      );
    } finally {
      epoch.current++;
      setBusy(false);
    }
  }
  function prepare() {
    return run(async () => {
      const [{ workspaces }, items] = await Promise.all([
        request("shareAudience", {}),
        request("execute", { id, command: { op: "list" } }),
      ]);
      setData({
        workspaces: workspaces.filter((w) => w.readers.length && (!ws.slug || w.id === id)),
        items,
      });
      setTeam(null);
      setReader(null);
      setRoots([]);
      setFilter("");
    });
  }
  const pick = (entries, chosen, onPress) =>
    entries.map((row) => (
      <SettingsRow
        key={row.id}
        title={row.name}
        wrap
        chosen={chosen === row.id}
        onPress={busy ? undefined : () => onPress(row)}
      />
    ));
  const shown =
    data?.items.filter((row) =>
      row.name.toLowerCase().includes(filter.trim().toLowerCase()),
    ) ?? [];
  return (
    <SettingsGroup title="Sharing">
      <Text>{availability}</Text>
      {live ? (
        <>
          <SettingsRow
            title={stateNames[status.state]}
            value={[
              status.name,
              status.editable ? "Can edit" : "Read only",
              status.mcp ? "MCP allowed" : "MCP off",
            ].join(" · ")}
            wrap
          />
          <Button
            label="Stop sharing"
            kind="quiet"
            disabled={busy}
            onPress={() =>
              run(async () => {
                setStatus(await request("stopSharing", { id }));
                setData(null);
              })
            }
          />
        </>
      ) : !data ? (
        <>
          {status?.state === "stopped" && <Text>{stateNames.stopped}</Text>}
          <Button
            kind="quiet"
            label={busy ? "Checking access…" : "Share notes…"}
            disabled={busy || !status}
            onPress={prepare}
          />
        </>
      ) : (
        <>
          {!data.workspaces.length ? (
            <Text>
              You need a shared workspace you own with at least one other
              member.
            </Text>
          ) : !team ? (
            <SettingsGroup title="Choose a shared workspace">
              {pick(data.workspaces, null, setTeam)}
            </SettingsGroup>
          ) : (
            <>
              <SettingsRow
                title="Workspace"
                wrap
                value={team.name}
                onPress={
                  busy
                    ? undefined
                    : () => {
                        setTeam(null);
                        setReader(null);
                        setRoots([]);
                      }
                }
              />
              {!reader ? (
                <SettingsGroup title="Choose a person">
                  {pick(team.readers, null, (person) => {
                    setReader(person);
                    setEditable(false);
                    setMcp(false);
                  })}
                </SettingsGroup>
              ) : (
                <>
                  <SettingsRow
                    title="Shared with"
                    wrap
                    value={reader.name}
                    onPress={
                      busy
                        ? undefined
                        : () => {
                            setReader(null);
                            setRoots([]);
                          }
                    }
                  />
                  <SettingsRow
                    title="Access"
                    value={
                      editable
                        ? "Can edit notes and add, move or delete notes in shared folders"
                        : "Read only"
                    }
                    wrap
                    control={
                      reader.editable === true ? (
                        <RowButton
                          disabled={busy}
                          label={editable ? "Make read only" : "Allow editing"}
                          onPress={() => setEditable(!editable)}
                        />
                      ) : undefined
                    }
                  />
                  <SettingsRow
                    title="MCP apps"
                    value={
                      mcp
                        ? reader.name +
                          "’s authorized apps can " +
                          (editable ? "read and edit" : "read") +
                          " these notes"
                        : "Off"
                    }
                    wrap
                    control={
                      <RowButton
                        disabled={busy}
                        label={mcp ? "Turn off MCP" : "Allow MCP"}
                        onPress={() => setMcp(!mcp)}
                      />
                    }
                  />
                  <Text>
                    Choose notes and folders. Folders include future notes.
                    Private items inside stay hidden.
                  </Text>
                  {data.items.length > 10 && (
                    <FieldBox
                      label="Find a note or folder"
                      value={filter}
                      onChangeText={setFilter}
                    />
                  )}
                  {shown.slice(0, 100).map((row) => (
                    <SettingsRow
                      key={row.id}
                      title={row.name}
                      wrap
                      value={row.kind === "folder" ? "Folder" : "Note"}
                      chosen={roots.includes(row.id)}
                      onPress={
                        busy
                          ? undefined
                          : () =>
                              setRoots((ids) =>
                                ids.includes(row.id)
                                  ? ids.filter((x) => x !== row.id)
                                  : [...ids, row.id],
                              )
                      }
                    />
                  ))}
                  {shown.length > 100 && (
                    <Text>
                      Showing the first 100. Narrow your search to see more.
                    </Text>
                  )}
                  {!shown.length && <Text>No notes or folders found.</Text>}
                  <RowButtons>
                    <RowButton
                      kind="primary"
                      disabled={!roots.length || busy}
                      label={
                        busy
                          ? "Connecting…"
                          : roots.length
                            ? "Share " +
                              roots.length +
                              (roots.length === 1 ? " item" : " items")
                            : "Share selected items"
                      }
                      onPress={() =>
                        run(async () => {
                          const result = await request("startSharing", {
                            id,
                            workspace: team.id,
                            reader: reader.id,
                            roots,
                            editable,
                            mcp,
                          });
                          setStatus(result);
                          setData(null);
                        })
                      }
                    />
                    <RowButton
                      label="Cancel"
                      disabled={busy}
                      onPress={() => setData(null)}
                    />
                  </RowButtons>
                </>
              )}
            </>
          )}
          {!reader && (
            <Button
              kind="quiet"
              label="Cancel"
              disabled={busy}
              onPress={() => setData(null)}
            />
          )}
        </>
      )}
      {failure && <div role="alert">{failure}</div>}
    </SettingsGroup>
  );
}
