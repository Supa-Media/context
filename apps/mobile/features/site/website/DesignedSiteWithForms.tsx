/**
 * A designed page with a Context form on it (`siteForms.ts`): the page is
 * handed `submitThroughLink`, the collect link's one write, and nothing else.
 * A page with no form never reaches here, so it needs no Convex client.
 */

import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { SITE_FORM_ATTRIBUTE, type ResolvedWebsitePage, type WebsiteDesign } from "@context/shared";
import { DesignedSite } from "./DesignedSite";

/** Whether the page's sanitized frame or layout draws a Context form. */
export function hasSiteForm(design: WebsiteDesign): boolean {
  return `${design.frame ?? ""}${design.template ?? ""}`.includes(`${SITE_FORM_ATTRIBUTE}=`);
}

export function DesignedSiteWithForms(props: {
  view: Extract<ResolvedWebsitePage, { kind: "page" }>;
  design: WebsiteDesign;
  navigate: (routePath: string) => void;
  hrefFor: (routePath: string) => string;
  prefetch?: (routePath: string) => void;
}) {
  const submit = useAction(api.functions.collect.submitThroughLink);
  return <DesignedSite {...props} submitForm={submit} />;
}
