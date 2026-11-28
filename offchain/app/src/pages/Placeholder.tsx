import { Link } from "../router";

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
