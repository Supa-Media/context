import type { NeedsMore, Nothing } from "../needsMore";
import { createElement, useEffect, useRef, useState } from "react";
import type { WebView, WebViewMessageEvent } from "react-native-webview";
import type { UIImagePickerPreferredAssetRepresentationMode } from "expo-image-picker";
import type { OnPhone, PicturePage as MailPage, sharePicture as share } from "@context/mail/host/pictures";

/** Load each native library at the action that needs it. Tests supply the same calls here. */
export const native = {
  photos: async () => (await import("expo-image-picker")).launchImageLibraryAsync,
  files: async () => (await import("expo-document-picker")).getDocumentAsync,
  page: async () => (await import("react-native-webview")).WebView,
  storage: () => import("expo-file-system"),
  sharing: () => import("expo-sharing"),
};

/** Ask for JPEG rather than an iPhone's HEIC, so the recipient can open it in a browser. */
const AS_JPEG = "compatible" as UIImagePickerPreferredAssetRepresentationMode.Compatible;
export async function choosePhotos(room: number): Promise<OnPhone[]> {
  const choose = await native.photos();
  const result = await choose({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: room, orderedSelection: true, quality: 0.7, preferredAssetRepresentationMode: AS_JPEG });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({ uri: asset.uri, name: asset.fileName ?? "", type: asset.mimeType ?? "image/jpeg", size: asset.fileSize ?? 0 }));
}

export async function chooseDocuments(types: readonly string[]): Promise<OnPhone[]> {
  const choose = await native.files();
  const result = await choose({ type: [...types], multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return result.assets.map((asset) => ({ uri: asset.uri, name: asset.name, type: asset.mimeType ?? "", size: asset.size ?? 0 }));
}

export async function sharePicture(picture: Parameters<typeof share>[0]) {
  const { shareAsync } = await native.sharing();
  if ("uri" in picture) return shareAsync(picture.uri, { mimeType: picture.type });
  const { File, Paths } = await native.storage();
  const file = new File(Paths.cache, picture.name.replace(/[^\p{L}\p{N}. _-]/gu, "") || "Picture");
  file.create({ overwrite: true });
  file.write(picture.base64, { encoding: "base64" });
  return shareAsync(file.uri, { mimeType: picture.type });
}

let made = 0;
type Page = { Browser: typeof WebView; storage: Awaited<ReturnType<typeof native.storage>> };

export function PicturePage({ uri, html, script, onMessage, onError }: Parameters<typeof MailPage>[0]) {
  const [page, setPage] = useState<Page | null>(null);
  const view = useRef<WebView>(null);
  const failed = useRef(onError);
  failed.current = onError;
  useEffect(() => {
    let active = true;
    void Promise.all([native.page(), native.storage()]).then(
      ([Browser, storage]) => { if (active) setPage({ Browser, storage }); },
      () => { if (active) failed.current(); },
    );
    return () => { active = false; };
  }, []);
  if (page === null) return null;
  const { File, Paths } = page.storage;
  const give = async () => {
    try {
      const encoded = await new File(uri).base64();
      view.current?.injectJavaScript(script(encoded));
    } catch {
      onError();
    }
  };
  const save = (bytes: Uint8Array) => {
    const file = new File(Paths.cache, `mail-picture-${Date.now()}-${(made += 1)}.jpg`);
    file.create({ overwrite: true });
    file.write(bytes);
    return file.uri;
  };
  return createElement(page.Browser, {
    ref: view,
    source: { html },
    originWhitelist: ["about:blank"],
    onLoadEnd: () => void give(),
    onMessage: (event: WebViewMessageEvent) => onMessage(event.nativeEvent.data, save),
    onError,
    onContentProcessDidTerminate: onError,
    onRenderProcessGone: onError,
  });
}

type Fits<Host extends Contract, Contract> = Host;
export type HostPictures = Fits<typeof import("./pictures"), typeof import("@context/mail/host/pictures")>;
export type HostPicturesAsks = Nothing<NeedsMore<typeof import("./pictures"), typeof import("@context/mail/host/pictures")>>;
