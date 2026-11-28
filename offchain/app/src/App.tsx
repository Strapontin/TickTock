import { Layout } from "./components/Layout";
import { isTestnet } from "./config";
import { Markets } from "./pages/Markets";
import { Pool } from "./pages/Pool";
import { Portfolio } from "./pages/Portfolio";
import { Testnet } from "./pages/Testnet";
import { NotFound, Planned } from "./pages/Placeholder";
import { matchPath, usePath } from "./router";

function Page({ path }: { path: string }) {
  if (path === "/") return <Markets />;
  const pool = matchPath("/pool/:poolId", path);
  if (pool) return <Pool poolId={pool.poolId!} />;
  if (path === "/portfolio") return <Portfolio />;
  if (isTestnet && path === "/testnet") return <Testnet />;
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
