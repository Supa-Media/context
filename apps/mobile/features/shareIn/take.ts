import { requireOptionalNativeModule } from "expo-modules-core";
import { shareKeyOf } from "./address";
import { sharedFrom, type Shared } from "./shared";

interface Subscription { remove(): void }
interface ShareModule {
  addListener(name: "onChange" | "onError", listener: (event: { value?: unknown }) => void): Subscription;
  getShareIntent(url: string): Promise<void>;
  clearShareIntent(key: string): void;
}

export async function takeShared(url: string): Promise<Shared | null> {
  const key = shareKeyOf(url);
  if (key === null) return null;
  const phone = requireOptionalNativeModule<ShareModule>("ExpoShareIntentModule");
  if (!phone) return null;

  const subscriptions: Subscription[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The promise from getShareIntent may finish before an event, or without one.
    const value = await new Promise<unknown>((resolve) => {
      const failed = () => resolve(null);
      timer = setTimeout(failed, 10_000);
      subscriptions.push(phone.addListener("onChange", (event) => resolve(event?.value)));
      subscriptions.push(phone.addListener("onError", failed));
      void Promise.resolve(phone.getShareIntent(url)).catch(failed);
    });
    return sharedFrom(value);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    for (const subscription of subscriptions) {
      try { subscription.remove(); } catch { /* Still remove the other listener. */ }
    }
    try { phone.clearShareIntent(key); } catch { /* The native copy may already be gone. */ }
  }
}
