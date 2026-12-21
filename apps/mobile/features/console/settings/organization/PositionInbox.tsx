import type { Id } from "@context/convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { Button } from "../../../design/components/Button";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { noteLinkPath } from "../../noteLink";
import { MCP_ENDPOINT } from "../../placeholderData";
import { requestAuthority } from "./projectAuthority";

type Thread = {
  path: string;
  thread: string;
  from: string;
  at: number;
  open: boolean;
};
type Page = { threads: Thread[]; more: boolean };
type Props = {
  workspaceId: string;
  slug: string;
  position: string;
  canRead: boolean;
  version: number;
};
export function PositionInbox({
  workspaceId,
  slug,
  position,
  canRead,
  version,
}: Props) {
  const mint = useConsoleGrant();
  const [offset, page] = useState<number | null>(null);
  const [attempt, retry] = useState(0);
  const [loaded, setLoaded] = useState<{
    mint: typeof mint;
    offset: number;
    attempt: number;
    result: Page | null;
  }>();
  const result =
    loaded?.mint === mint &&
    loaded?.offset === offset &&
    loaded?.attempt === attempt
      ? loaded.result
      : undefined;
  useEffect(() => {
    if (offset === null || !canRead) return;
    let current = true;
    async function load(start: number) {
      try {
        const response = await requestAuthority({
          url: `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(slug)}/files/project-authority`,
          workspaceId,
          request: { action: "chart", position, offset: start },
          token: async (refresh) =>
            (
              await mint(
                { workspaceId: workspaceId as Id<"workspaces"> },
                refresh,
              )
            ).accessToken,
        });
        const inbox = response.inbox as Page | undefined;
        if (response.version !== version || !Array.isArray(inbox?.threads))
          throw Error();
        if (current) setLoaded({ mint, attempt, offset: start, result: inbox });
      } catch {
        if (current) setLoaded({ mint, attempt, offset: start, result: null });
      }
    }
    void load(offset);
    return () => {
      current = false;
    };
  }, [mint, position, canRead, offset, attempt, slug, version, workspaceId]);
  return (
    <View style={{ gap: space.x2 }}>
      <Text variant="rowSub" selectable>
        Mail to role:{position}
      </Text>
      {canRead && (
        <Button
          label={offset === null ? "Open inbox" : "Hide inbox"}
          onPress={() => {
            setLoaded(undefined);
            page(offset === null ? 0 : null);
          }}
        />
      )}
      {canRead && offset !== null && (
        <>
          {result === undefined ? (
            <Text variant="rowSub">Loading mail…</Text>
          ) : result === null ? (
            <>
              <Text variant="rowSub" role="alert">
                Couldn’t open this inbox. Check the position note’s holder and your
                access.
              </Text>
              <Button label="Retry" onPress={() => retry((a) => a + 1)} />
            </>
          ) : (
            <>
              {!result.threads.length && (
                <Text variant="rowSub">No visible mail here yet.</Text>
              )}
              {result.threads.map((t) => (
                <Button
                  key={JSON.stringify([t.path, t.thread])}
                  label={`${t.open ? "Open" : "Answered"} · ${t.from} · ${t.thread}`}
                  onPress={() =>
                    void Linking.openURL(
                      "https://context.lc" + noteLinkPath(slug, t.path),
                    )
                  }
                />
              ))}
              {offset > 0 && (
                <Button label="Previous" onPress={() => page(offset - 50)} />
              )}
              {result.more && (
                <Button label="Next" onPress={() => page(offset + 50)} />
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}
