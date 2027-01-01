import { useMemo, useRef } from "react";
import { useCleanUrls } from "../../urls/cleanUrls";
import { projectsFolderNow } from "../files/jobIcons/jobFoldersNow";
import { parentPath } from "../files/paths";
import { goToLevel, HOME_LABEL } from "../home/phoneBack";
import type { ConsoleRouter } from "../layout/types";
import type { MailRoute } from "../mail/page/MailRouteContext";
import { browseHref } from "../nav";
import type { OrgRoute } from "../organization/page/OrgRouteContext";
import { selectedContext, type ConsoleData } from "../types";

export type WorkPlace = "projects" | "org";

/** The Work tab: the Projects folder and the Organization app, each absent where this workspace has none. */
export interface PhoneWork {
  /** The one on screen. */
  at: WorkPlace | null;
  projects: (() => void) | null;
  org: (() => void) | null;
}

export const NO_WORK: PhoneWork = { at: null, projects: null, org: null };

/** Whether there is a Projects folder to open. Until the top of the workspace has listed there may be. */
export function hasProjects(listings: ConsoleData["files"]["listings"], folder: string): boolean {
  const around = listings[parentPath(folder)];
  return around === undefined || around.entries.some((each) => each.path === folder);
}

/**
 * How the phone's tabs move the console: Home and Projects are places in the notes, and Organization, like Mail, is a
 * page with an address of its own over them.
 */
export function usePhoneWork({ data, router, mail, org }: { data: ConsoleData; router: Pick<ConsoleRouter, "push">; mail: MailRoute | undefined; org: OrgRoute | undefined }): { work: PhoneWork; goHome: () => void } {
  const cleanUrls = useCleanUrls();
  const { files } = data;
  const folder = projectsFolderNow();
  const at: WorkPlace | null = mail?.open === true ? null : org?.open === true ? "org" : files.selectedPath === folder ? "projects" : null;
  const latest = useRef({ data, router, mail, org, folder, cleanUrls });
  latest.current = { data, router, mail, org, folder, cleanUrls };
  const acts = useMemo(() => {
    const over = () => (latest.current.mail?.open === true ? latest.current.mail.closeMail : latest.current.org?.open === true ? latest.current.org.closeOrg : null);
    return {
      goHome: () => {
        const { data, router, cleanUrls } = latest.current;
        const covered = over() !== null;
        const slug = selectedContext(data)?.slug;
        // The notes are put on Home first: a page over them closes onto whatever they are on.
        if (!goToLevel({ folder: null, label: HOME_LABEL, view: "inbox" }, data.files) || !covered || slug === undefined) return;
        router.push(browseHref(slug, { cleanUrls }));
      },
      projects: () => {
        const { data, folder } = latest.current;
        // A page over the notes closes by itself when they move, and is closed here when they are already there.
        if (data.files.selectedPath === folder) over()?.();
        else data.files.select(folder);
      },
      org: () => latest.current.org?.openOrg(),
    };
  }, []);
  const [projects, organization] = [hasProjects(files.listings, folder), org !== undefined];
  const work = useMemo<PhoneWork>(() => ({ at, projects: projects ? acts.projects : null, org: organization ? acts.org : null }), [at, projects, organization, acts]);
  return { work, goHome: acts.goHome };
}
