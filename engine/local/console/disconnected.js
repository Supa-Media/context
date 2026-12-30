// Only bundled in the device build. No cloud client, sign-in, subscriptions or transport.
const unavailable = async () => {
  throw Error("Cloud actions are unavailable on this device");
};
const client = {
  query: unavailable,
  mutation: unavailable,
  action: unavailable,
};
const auth = { isLoading: false, isAuthenticated: false };
const empty = {};
export const useQuery = () => undefined,
  useQueries = () => empty,
  useConvex = () => client,
  useMutation = () => unavailable,
  useAction = () => unavailable,
  useAuthToken = () => null,
  useConvexAuth = () => auth;
export const useAuthActions = () => ({
  signOut: async () => location.reload(),
  signIn: unavailable,
});
export const usePaginatedQuery = () => ({
  results: [],
  status: "Exhausted",
  loadMore: unavailable,
});
