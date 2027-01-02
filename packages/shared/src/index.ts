/**
 * Shared utilities and types for Context.
 *
 * Imported by both the mobile app and the Convex functions. What belongs here
 * is anything **two packages must agree about** — a rule with a copy on each
 * side of a package boundary is a rule that will drift, and its two copies are
 * then tested separately or not at all.
 *
 * A reusable pipeline's path filters cannot see a cross-package import, so a
 * test that reaches across a boundary is generally skipped on exactly the
 * changes it exists to catch. That is true of `consentScopes.test.ts` and is
 * *not* the reason this particular pair moved: `gateway-contracts.yml` carries
 * no `paths` filter and runs the whole control-plane suite on every pull
 * request into `main`, so both halves were already reached. What was wrong was
 * having two copies at all. `packages/shared/**` being in both the `mobile` and
 * `convex` change filters is what makes this a safe place to put the one copy —
 * see `email.ts` for when that was read and where.
 */

export const APP_NAME = "Context";
export const APP_SLUG = "context";

export { normalizeEmail } from "./email";

/**
 * A share link's URL, built in the two places that build one: the console's
 * Copy link, and the control plane answering an agent that asked for a link.
 * See `shareLink.ts` for why it is not two builders.
 */
export {
  MAX_SHARE_SLUG,
  SHARE_ROUTE,
  isShareToken,
  shareSegment,
  shareSlug,
  shareTokenFromSegment,
} from "./shareLink";

/**
 * The one shared workspace every account reaches without an invitation.
 *
 * Here rather than in either app because both sides have to agree about it and
 * neither owns it: the control plane decides who reaches it, and the console
 * decides how it is drawn and — the part a second copy would get wrong — that
 * it does not count as "this person has a context of their own".
 */
export {
  CHAT_HOMES_FOLDER,
  PINNED_CONTEXT_ROLE,
  PINNED_CONTEXT_SLUG,
  isPinnedContextSlug,
} from "./pinnedContext";
/**
 * The landing pages (`/a` to `/c`) and the rule that names them, and the ad a
 * visit came from. The waitlist records both, so both halves read them here.
 */
export {
  AD_CAMPAIGN_FIELD_MAX,
  adCampaignFromSearch,
  adCampaignLabel,
  adCampaignOf,
  type AdCampaign,
  RETIRED_LANDING_PAGES,
  DEFAULT_LANDING_PAGE,
  LANDING_PAGES,
  landingPageFromPath,
  landingPageOf,
  type LandingPage,
} from "./landingPages";
export {
  FIRST_TOUCH_FIELD_MAX,
  firstTouchFromLocation,
  firstTouchOf,
  isSignupChannel,
  LANDING_SEGMENTS,
  landingSegmentOf,
  referrerOriginOf,
  SIGNUP_CHANNELS,
  signupChannelOf,
  isTextedSource,
  refTokenOf,
  TEXTED_SOURCES,
  type TextedSource,
  REF_TOKEN,
  type FirstTouch,
  type SignupChannel,
  type InvitedAs,
  type SignupFacts,
} from "./signupChannel";
export {
  DESTRUCTIVE_ACTION_ACKNOWLEDGEMENT,
  matchesDestructiveActionAcknowledgement,
} from "./acknowledgement";

/**
 * Where Stripe sends somebody back to, built once for both sides.
 *
 * The control plane mints the URL and the app owns the routes, and while the
 * two lived apart the control plane sent a completed payment to a path that is
 * not a route at all. See `checkoutReturn.ts`.
 */
export {
  CHECKOUT_PARAM,
  checkoutOutcomeFrom,
  checkoutReturnPath,
  contextSegment as checkoutContextSegment,
  integrationsSettingsPath,
  portalReturnPath,
  premiumSettingsPath,
  type CheckoutOrigin,
  type CheckoutOutcome,
} from "./checkoutReturn";

/**
 * The link engine: what a link between two notes is, and how it is rewritten so
 * a rename or a move does not break it. Used by the control plane's file
 * operations and by the console's editor.
 *
 * Its twin lives in the gateway, which cannot import this package — see the
 * module's own header for why, and for the parity test that keeps the two
 * honest.
 */
export {
  codeRanges,
  dirOf,
  expressLink,
  indexByName,
  normalizeSegments,
  pageCopyOriginal,
  parseLinks,
  relativePath,
  resolveLink,
  styleOf,
} from "./links";
export type { Link, LinkStyle } from "./links";
export { rewriteLinks } from "./linkRewrite";
export type { RewriteOptions } from "./linkRewrite";

/**
 * What a workspace shows in its mark: a photo from its own bucket, a single
 * emoji, or nothing, which is the letter it has always drawn.
 *
 * Here because the two sides own different halves of one rule. The control
 * plane decides what may be stored — one emoji and no more, an image type a
 * browser will actually draw — and the console decides what may be offered and
 * has to pre-flight the same limits before it uploads. Two copies of "is this
 * one emoji" is the shape that drifts, and the drift is silent: a picker that
 * offers what the server refuses.
 */
export {
  WORKSPACE_ICON_CONTENT_TYPES,
  WORKSPACE_ICON_EMOJI,
  WORKSPACE_ICON_EXTENSIONS,
  WORKSPACE_ICON_MAX_BYTES,
  WORKSPACE_ICON_MAX_EMOJI_LENGTH,
  isSingleEmoji,
  type WorkspaceIcon,
} from "./workspaceIcon";

/** A workspace's own emoji: names, leaves and `:name:` shortcodes. */
export {
  CUSTOM_EMOJI_EXTENSIONS,
  CUSTOM_EMOJI_LEAF_PREFIX,
  CUSTOM_EMOJI_MAX_BYTES,
  CUSTOM_EMOJI_NAME,
  customEmojiLeaf,
  customEmojiNameFrom,
  customEmojiShortcode,
  publishedEmojiNames,
  findShortcodes,
  parseCustomEmojiLeaf,
} from "./customEmoji";

/** The pasted pictures a published page embeds, carried with it. */
export { PUBLISHED_IMAGE_LEAF, publishedImageLeaves } from "./publishedImages";
export { MAX_LINKED_PICTURES, MAX_SITE_PICTURE_BYTES, encodeSitePath, sitePictureAddress, sitePictureType } from "./sitePictureAddress";
export { MAX_PUBLISHED_FILE_BYTES, PUBLISHED_FILE_LEAF, publishedFileIn, publishedFileLeaves, siteFileAddress } from "./publishedFiles";
export { previewImageField, websitePreviewImage, type WebsitePreviewImage } from "./websitePreviewImage";

/**
 * The path-only contract for bucket-backed website routes. Page metadata and
 * source-reference parsing remain separate so an open product decision cannot
 * silently change route ownership.
 */
export {
  DEFAULT_WEBSITE_ROOT,
  WEBSITE_PLATFORM_ROOT_ASSET_PATTERN,
  WEBSITE_RESERVED_FIRST_SEGMENTS,
  compileWebsiteRoutes,
  websiteRouteLookupKey,
  type WebsiteRoute,
  type WebsiteRouteCompilation,
  type WebsiteRouteDiagnostic,
  type WebsiteRouteDiagnosticCode,
  type WebsiteRouteOptions,
  websiteFileAddressAlias,
} from "./websiteRoutes";
export { SITES_DOMAIN, sitesSubdomainHandle } from "./sitesDomain";
export {
  buildWebsiteRouteStatuses,
  parseWebsitePage,
  websiteFormPrivateProblems,
  websitePageTitle,
  type ParsedWebsitePage,
  type WebsitePageSource,
} from "./websiteMetadata";
export {
  MAX_REFERENCED_WEBSITE_NOTES,
  isWebsiteRootKey,
  referencedWebsiteKey,
  websiteFolderPath,
  websiteFolderReference,
} from "./websiteFolders";
export {
  WEBSITE_CONTRACT_VERSION,
  WEBSITE_STARTER_MARKDOWN,
  summarizeWebsiteRoutes,
} from "./websiteContract";
export type {
  ResolvedWebsiteAddress,
  ResolvedWebsitePage,
  WebsiteEnableResult,
  WebsiteDesign,
  WebsiteNavigationItem,
  WebsitePublishResult,
  WebsiteRouteAudience,
  WebsiteRouteProblem,
  WebsiteRouteProblemCode,
  WebsiteRoutePublicationStatus,
  WebsiteRouteStatus,
  WebsiteRouteSummary,
  WebsiteStateView,
} from "./websiteContract";
export {
  CAST_CHAT_LAYOUTS,
  CAST_CHAT_LOOKS,
  CAST_PACES,
  CAST_PHONE_LAYOUTS,
  MAX_CAST_STEPS,
  castStepSources,
  setCastPace,
  splitWebsiteCast,
  stripWebsiteCast,
  type CastActing,
  type CastActor,
  type CastActorKind,
  type CastChatLayout,
  type CastChatLook,
  type CastChatSetup,
  type CastPaceName,
  type CastPhoneLayout,
  type CastShown,
  type CastStep,
  type CastStepSource,
  type WebsiteCast,
  type CastTerminal,
  type CastTerminalStep,
} from "./websiteCast";
export { MAX_CAST_OUTPUT_LINES } from "./castTerminal";
export {
  CAST_EDIT_KINDS,
  castActorNamed,
  castActors,
  castStepLine,
  castStepWords,
  insertCastStep,
  moveCastStep,
  renameCastActor,
  replaceCastStep,
  withCastActor,
  withCastKind,
  withCastWords,
  type CastEditKind,
} from "./castEdit";
export { JOIN_OPEN, hasWebsiteJoin, stripWebsiteJoin } from "./websiteJoin";
export {
  DEVLOG_EXPLORING_DISCLAIMER,
  DEVLOG_PAGE_FILE,
  DEVLOG_PAGE_PATH,
  DEVLOG_SECTIONS,
  devlogPromiseProblems,
  isDevlogObjectKey,
  latestDevlogWeek,
  parseDevlog,
  promiseIn,
  type DevlogSectionKey,
  type DevlogWeek,
} from "./devlog";
export {
  CLIENT_REPORT_ID_PATTERN,
  ERROR_NAME_PATTERN,
  EVENT_ID_PATTERN,
  FEEDBACK_LIMITS,
  FEEDBACK_PLATFORMS,
  FEEDBACK_SOURCES,
  ROUTE_PLACEHOLDERS,
  ROUTE_SEGMENTS,
  SYSTEM_FAMILIES,
  VERSION_PATTERN,
  isActivityLine,
  isCleanRoute,
  type FeedbackPlatform,
  type FeedbackSource,
  type SystemFamily,
} from "./feedbackReport";
export {
  REPORT_EMAIL,
  REPORT_LIMITS,
  REPORT_REASONS,
  REPORT_REASON_LABELS,
  REPORT_TARGET_KINDS,
  reportMailto,
  type ReportReason,
  type ReportTargetKind,
} from "./contentReport";
export {
  IN_APP_MESSAGES,
  MESSAGE_VARIANT_PATTERN,
  STORED_MESSAGE_IDS,
  isInAppMessageId,
  messageAnswered,
  type InAppMessageId,
  type InAppMessageKind,
  type InAppMessageScope,
  type InAppMessageSpec,
} from "./inAppMessages";

/** Website designs: layouts, stylesheets and the sanitizers they are drawn through. */
export * from "./siteDesign";
export { rawHtmlShown } from "./notePage/rawHtml";
export { dnsHostSteps, rootRecordType, type DnsHostSteps } from "./dnsHosts";
export {
  ACTIVE_EVENT,
  ACTIVE_INTERVAL_SECONDS,
  BUTTON_EVENT,
  USAGE_BUTTONS,
  isUsageButton,
  type UsageButton,
} from "./usageButtons";
export * from "./usageJourneys";
export * from "./visitSource";
export {
  CLOUD_TRANSCRIPTION_CONSENT_VERSION,
  CLOUD_TRANSCRIPTION_DISCLOSURE,
  DICTATION_CONSENT_COPY,
  DICTATION_CONSENT_VERSION,
  DICTATION_DISCLOSURE,
  DICTATION_SETTINGS_COPY,
  NO_TRANSCRIPTION_CONSENT,
  PRIVACY_POLICY_URL,
  TRANSCRIPTION_CONSENT_COPY,
  TRANSCRIPTION_CONSENT_REQUIRED,
  TRANSCRIPTION_SETTINGS_COPY,
  isCurrentDictationConsent,
  isCurrentTranscriptionConsent,
} from "./transcriptionConsent";

/**
 * The machine protocol's types, generated from `machineProtocol.schema.json`:
 * what a person's machine runner and its workspace object say to each other
 * (docs/decisions/texting-assistant/machines.md). A namespace, because its
 * short names (`Status`, `Result`, `Tool`) would collide with others here.
 */
export * as MachineProtocol from "./machineProtocol.generated";

/** The stored name of a pasted picture, shared by the control plane and an offline phone. */
export { PASTE_IMAGE_EXTENSIONS, PASTE_IMAGE_HASH_LENGTH, pasteImageLeafOf } from "./pasteImage";

/** Clean URLs (SUPA-233 Option A): off-by-default flag, normalization, and protected routes. */
export {
  CLEAN_URLS_FLAG,
  CLEAN_URLS_ENV_VAR,
  CLEAN_URL_CONFLICT_NAMES,
  PROTECTED_TOP_LEVEL_SEGMENTS,
  isCleanUrlsEnvOn,
  isProtectedTopLevelSegment,
  normalizeWorkspaceSlug,
  normalizeUrlSegment,
  normalizeNotePath,
  cleanSitePath,
  cleanConsolePath,
  cleanConsoleUrl,
  hasPercentEncoding,
} from "./cleanUrls.cjs";
