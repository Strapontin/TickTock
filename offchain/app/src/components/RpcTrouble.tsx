/** Shown when chain reads fail: on the public endpoints, that's usually a rate limit, and queries retry on their own. */
export function RpcTrouble({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div className="rounded-lg border border-line bg-warn-soft px-4 py-2 text-sm">
      The network's public RPC is refusing some requests, usually because of a rate limit. The page keeps retrying.
    </div>
  );
}
