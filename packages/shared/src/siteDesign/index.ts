/** Website designs: code notes, their sanitizers and the layout templates. */
export { SITE_FORM_ATTRIBUTE, SITE_FORM_DONE_ATTRIBUTE, SITE_PICTURE_ADDRESS, sanitizeSiteHtml, safeSiteHref, type SanitizedHtml, type SiteHtmlOptions } from "./html";
export {
  SITE_ID_PREFIX,
  googleFontsUrl,
  isPictureData,
  sanitizeSiteCss,
  sanitizeStyleAttribute,
  type SanitizedCss,
  type SiteCssOptions,
  type SiteRemoval,
} from "./css";
export { spotifyPlayerHtml, spotifyPlayerLine, spotifyPlayerLink, type SpotifyPlayer } from "./spotify";
export { decodeEntities, escapeHtml } from "./entities";
export {
  DEFAULT_SITE_FRAME,
  SITE_SCOPE,
  SITE_SCOPE_CLASS,
  composeSitePage,
  siteTemplateProblems,
  type SiteDesignSource,
  type SiteNavItem,
  type SitePageData,
  type SiteSection,
} from "./template";
export {
  WEBSITE_FRAME_FILE,
  WEBSITE_LAYOUT_NAME,
  websiteCodeBlock,
  websiteCodeLanguage,
  websiteCodeName,
  type CodeBlockResult,
  type WebsiteCodeLanguage,
  type WebsiteCodeRole,
} from "./codeNotes";
export { SITE_BASE_CSS } from "./baseCss";
