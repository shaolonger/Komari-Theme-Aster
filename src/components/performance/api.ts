import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { fetchWithTimeout } from "@/utils/abort";
import type { Overview, History } from "./metrics";
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const r = await fetchWithTimeout(
    "/api/aster-network-observatory/v2/" + path,
    {
      credentials: "same-origin",
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: JSON.stringify(body),
    },
    15000,
    signal,
  );
  const json = await r.json().catch(() => null);
  if (!r.ok || !json)
    throw new Error(
      json?.error ||
        "性能观测不可用，请确认已安装网络观测插件 v1.30.0 或更高版本",
    );
  return json;
}
export function usePerformance(days = 7) {
  const admin = useAuth().data?.logged_in === true;
  return useQuery({
    queryKey: ["performance", admin, days],
    queryFn: ({ signal }) =>
      api<Overview>(
        (admin ? "" : "public/") + "performance?days=" + days,
        "GET",
        undefined,
        signal,
      ),
    staleTime: 60000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
export function useHistory(id: string) {
  const admin = useAuth().data?.logged_in === true;
  return useQuery({
    queryKey: ["performance", admin, id, "history"],
    queryFn: ({ signal }) =>
      api<History>(
        (admin ? "" : "public/") +
          "performance/" +
          encodeURIComponent(id) +
          "/history",
        "GET",
        undefined,
        signal,
      ),
    staleTime: 30000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
