/** Agent Mail's ports over the live workspace: the gateway's reads, its socket, the console's editor and Tex's chat. */

import { useMemo, useRef } from "react";
import { useRouter, type Href } from "expo-router";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { approvalsScope } from "../../../../approvals/scope";
import { useApprovals } from "../../../../approvals/useApprovals";
import { useReachability } from "../../../../offline/reachability";
import { TexChatTab } from "../../../../tex/chat/TexChatTab";
import { useOptionalConsoleData } from "../../../ConsoleDataContext";
import type { FolderListSource } from "../../../files/listBlock/model";
import { askToAddBot } from "../../../files/folderPage/bots/addBotMemory";
import { BOTS_FOLDER } from "../../../files/folderPage/cards";
import { texChatTarget } from "../../../layout/slots";
import { settingsHref } from "../../../nav";
import type { MailRoute } from "../../page/MailRouteContext";
import { mailAhead } from "../../page/mailAhead";
import { askMailGatewayFor, mailNotesUrl } from "../../page/useMailNotes";
import { useOwedAsk } from "../../page/useOwed";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { visibilityTierForRole } from "../../../visibility";
import { useLiveSpeech } from "../../../../voice/phone/useLiveSpeech";
import type { Presence } from "../../../presence/usePresence";
import { consoleOrigin } from "../../../files/shareOrigin";
import { knowPeople } from "../data/names";
import { noteLinks } from "../data/noteLinks";
import { promptsOf } from "../data/prompts";
import type { MailParty } from "../data/types";
import type { MailPorts, PageBody, TexBodyProps } from "../ports";
import { LivePage } from "./LivePage";
import { botsIn } from "../data/botState";
import { liveApi } from "./liveApi";
import { liveFiles } from "./liveFiles";
import { liveOutbox } from "./liveOutbox";
import { liveMail } from "./liveSocket";
import { savedFor } from "./savedPort";
import { pageReturnFor } from "../../../pageReturnMemory";
import { useFlagWhereConnected } from "../../../../flags/useFlag";
import { useLiveBot } from "./useLiveBot";
import { newChatWith, Wire } from "./wire";

const NO_CONTEXTS: never[] = [];

export function useLivePorts({ route, presence, folderLists, onOpen }: { route: MailRoute; presence: Presence | undefined; folderLists: FolderListSource | undefined; onOpen: (path: string) => void }): MailPorts {
  const data = useOptionalConsoleData();
  // Known before anything below is drawn: a person is called what their account says.
  const members = data?.members.members;
  useMemo(() => knowPeople(members ?? []), [members]);
  const { workspaceId } = route;
  const me = route.me ?? "";
  const mint = useConsoleGrant();
  const grant = useRef(mint);
  grant.current = mint;

  // One of each for as long as the page is on this workspace: a new one would read everything again.
  const mail = useMemo(() => {
    const url = mailNotesUrl(MCP_ENDPOINT);
    const wire = new Wire(me);
    botsIn(workspaceId);
    const token = async (refresh: Parameters<typeof mint>[1]) => (await grant.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken;
    return {
      wire,
      api: { ...liveApi(async (body) => {
        if (url === null) return null;
        if (mailAhead().has(body)) {
          // Taking the token first is what lets its lists be taken (`mailAhead.ts`).
          await token(false).catch(() => null);
          const early = await mailAhead().answer(workspaceId, body);
          if (early !== null) return early;
        }
        return askMailGatewayFor({ url, token, body });
      }, wire), askedAt: () => {
        const at = mailAhead().askedAt(workspaceId);
        return at === null ? null : new Date(at).toISOString();
      } },
      files: url === null ? null : liveFiles({ url: url.replace(/\/files\/mail$/, "/files/attachment"), token }),
      live: url === null ? null : liveMail({ gatewayOrigin: new URL(url).origin, token, askedEarlier: () => mailAhead().askedAt(workspaceId) !== null }),
    };
    // `mint` is read through `grant`; only its type is used here.
  }, [workspaceId, me]);

  // Nothing is drawn from a saved copy, or kept, until the reader and their role are known.
  const tier = visibilityTierForRole(data?.contexts.find((each) => each.id === workspaceId)?.role);
  const saved = useMemo(() => (tier === "unknown" || me === "" ? null : savedFor(workspaceId, tier, me, mail.wire)), [workspaceId, tier, me, mail.wire]);
  // What the page remembers across closing and reopening while the flag is on (SUPA-527); off is today's fresh page.
  const keepPages = useFlagWhereConnected("app.page-return-memory");
  const pageReturn = useMemo(() => (keepPages && tier !== "unknown" && me !== "" ? pageReturnFor(workspaceId, tier, me) : null), [keepPages, workspaceId, tier, me]);

  const outbox = useMemo(() => (me === "" ? null : liveOutbox(workspaceId, me)), [workspaceId, me]);

  // The body is one component for the page's life; the room it draws through changes with the note.
  const room = useRef(presence);
  room.current = presence;
  const Page = useMemo<PageBody>(() => (props) => <LivePage {...props} presence={room.current} />, []);

  const scope = approvalsScope(data?.contexts ?? NO_CONTEXTS, workspaceId);
  const target = data === null ? null : texChatTarget(data);
  const approvals = useApprovals({ workspaceId: scope.workspaceId, workspaceIds: scope.workspaceIds, endpoint: data?.endpoint ?? null, enabled: target !== null && scope.workspaceId !== null, ownWorkspaceId: target?.workspaceId ?? null });
  const prompts = useMemo(() => (approvals.available ? promptsOf(approvals, workspaceId, target?.workspaceId ?? null) : null), [approvals, workspaceId, target?.workspaceId]);
  const held = useRef(approvals);
  held.current = approvals;
  const texId = target?.workspaceId;
  const texAt = target?.endpoint;
  const Tex = useMemo(
    () => (texId === undefined || texAt === undefined ? null : ({ active, onOpen }: TexBodyProps) => <TexChatTab onOpenNote={onOpen} workspaceId={texId} endpoint={texAt} approvals={held.current} active={active} />),
    [texId, texAt],
  );
  const slug = data?.contexts.find((each) => each.id === workspaceId)?.slug;
  // Position reviews and the owed list through the workspace's existing `project_authority` door.
  const authority = useOwedAsk(workspaceId, slug);
  const paths = data?.files.linkPaths;
  const links = useMemo(() => (slug === undefined ? undefined : noteLinks({ slug, paths: paths ?? [], origins: [consoleOrigin()] })), [slug, paths]);
  const canEdit = data?.files.canEdit === true;
  const router = useRouter();
  const here = data?.contexts.find((each) => each.id === workspaceId);

  return {
    me,
    api: mail.api,
    live: mail.live,
    files: mail.files,
    speech: useLiveSpeech(),
    saved,
    pageReturn,
    outbox,
    chatWith: (id) => mail.wire.chatOf(id) ?? newChatWith(id),
    sides: (chat, people) => mail.wire.sides(chat, people),
    ...(route.address === undefined || route.go === undefined ? {} : { address: { current: route.address, go: route.go } }),
    Page,
    ...(links === undefined ? {} : { links }),
    openFull: ({ path }) => onOpen(path),
    // A personal workspace has no bots page (`FolderPage.tsx`).
    ...(!canEdit || here === undefined || here.kind === "personal" ? {} : { addBot: () => (askToAddBot(workspaceId), onOpen(BOTS_FOLDER)) }),
    ...(here?.role !== "owner" ? {} : { invite: () => router.push(settingsHref(here.slug, "sharing") as Href) }),
    // A hook, called once by the page on every render.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useBot: (party: MailParty | null) => useLiveBot({ party, workspaceId, workspace: slug, me: route.me, source: folderLists, canEdit, onOpen }),
    Tex,
    tex: { working: false, waiting: approvals.items.length > 0 || approvals.texts.length > 0 },
    prompts,
    ...(authority === null ? {} : { authority }),
    offline: useReachability() === "offline",
  };
}
