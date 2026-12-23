import * as ExpoRouter from "expo-router";

type Route = { name: string; params?: object };
type Container = { current: { isReady(): boolean; getCurrentRoute(): Route | undefined } | null };

/*
 * Absent where a test mocks `expo-router` with only the hooks its own screen uses, as in `useOptionalLocalSearchParams.ts`.
 */
const useContainer: () => Container =
  (ExpoRouter as unknown as Partial<{ useNavigationContainerRef: () => Container }>).useNavigationContainerRef ?? (() => ({ current: null }));

const decoded = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(decoded);
  if (typeof value !== "string") return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
/** A route's params as the router's own hooks hand them over: decoded, those of a route under it not drawn yet with them. */
export function decodedParams(params: object | undefined): object | undefined {
  if (params === undefined) return undefined;
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, key === "params" && typeof value === "object" && value !== null && !Array.isArray(value) ? decodedParams(value as object) : decoded(value)]));
}

/**
 * The route on screen with its own params. `useGlobalSearchParams` merges in the params of every layout above it, which
 * keep what they were first opened with. It draws nothing again by itself: ask as something else about the address changes.
 */
export function useFocusedRoute(): () => Route | undefined {
  const container = useContainer();
  return () => {
    const route = container.current?.isReady() === true ? container.current.getCurrentRoute() : undefined;
    return route === undefined ? undefined : { name: route.name, params: decodedParams(route.params) };
  };
}
