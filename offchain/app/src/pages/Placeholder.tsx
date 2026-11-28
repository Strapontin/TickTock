import { Link } from "../router";

export function Planned({ title }: { title: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-8">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted">This page isn't built yet.</p>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="rounded-xl border border-line bg-panel p-8">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <Link to="/" className="mt-2 inline-block text-sm text-accent hover:underline">
        Back to the markets
      </Link>
    </div>
  );
}
