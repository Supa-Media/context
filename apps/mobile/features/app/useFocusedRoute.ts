import * as ExpoRouter from "expo-router";

type Route = { name: string; params?: object };
type Container = { current: { isReady(): boolean; getCurrentRoute(): Route | undefined } | null };

/*
 * Absent where a test mocks `expo-router` with only the hooks its own screen uses, as in `useOptionalLocalSearchParams.ts`.
 */
const useContainer: () => Container =
  (ExpoRouter as unknown as Partial<{ useNavigationContainerRef: () => Container }>).useNavigationContainerRef ?? (() => ({ current: null }));

/**
 * The route on screen with its own params, as the router holds them (still encoded, as its hooks do not hand them over). `useGlobalSearchParams` merges in the params of every layout above it, which
 * keep what they were first opened with. It draws nothing again by itself: ask as something else about the address changes.
 */
export function useFocusedRoute(): () => Route | undefined {
  const container = useContainer();
  return () => (container.current?.isReady() === true ? container.current.getCurrentRoute() : undefined);
}
