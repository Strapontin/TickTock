import { Layout } from "./components/Layout";
import { isTestnet } from "./config";
import { Markets } from "./pages/Markets";
import { NotFound, Planned } from "./pages/Placeholder";
import { matchPath, usePath } from "./router";

function Page({ path }: { path: string }) {
  if (path === "/") return <Markets />;
  if (matchPath("/pool/:poolId", path)) return <Planned title="Pool" />;
  if (path === "/portfolio") return <Planned title="Portfolio" />;
  if (isTestnet && path === "/testnet") return <Planned title="Testnet tools" />;
  if (path === "/about") return <Planned title="How it works" />;
  return <NotFound />;
}

export function App() {
  const path = usePath();
  return (
    <Layout>
      <Page path={path} />
    </Layout>
  );
}
