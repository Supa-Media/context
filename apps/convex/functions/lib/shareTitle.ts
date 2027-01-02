/** What a shared link unfurls with. The rule is `shareTitle.cjs` in `@context/shared`, which the gateway reads too. */
export {
  MAX_PREVIEW_TITLE,
  MAX_PREVIEW_CHILDREN,
  MAX_PREVIEW_CHILD_NAME,
  titleFromPath,
  normalizePreviewTitle,
  normalizePreviewChild,
  boundPreviewChildren,
  previewChildrenFrom,
} from "@context/shared/src/shareTitle.cjs";
