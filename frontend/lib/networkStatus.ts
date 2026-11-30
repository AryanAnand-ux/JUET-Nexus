export type ConnectionState = "online" | "offline" | "reconnecting" | "unavailable";

export function shouldShowConnectionBanner(
  state: ConnectionState,
  isRefreshing: boolean
): boolean {
  return state !== "online" && !(state === "reconnecting" && isRefreshing);
}
