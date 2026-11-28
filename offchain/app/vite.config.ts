import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The app imports the deployment files from the repository's deployments/ folder, outside offchain/.
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  // Relative asset paths and hash routes: the same build works at a domain's root (Vercel) and under a path
  // (GitHub Pages serves this repository at /TickTock/), with no server rewrites.
  base: "./",
  plugins: [react(), tailwindcss()],
  server: { fs: { allow: [repoRoot] } },
  test: { include: ["test/**/*.test.ts"] },
});
