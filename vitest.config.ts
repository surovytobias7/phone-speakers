import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        // Pure logic, plain Node.
        test: { name: "unit", include: ["test/unit/**/*.test.ts", "test/frontend.test.js", "test/i18n.test.js"], environment: "node" },
      },
      {
        // Worker + Room Durable Object inside workerd (Miniflare), configured from wrangler.jsonc.
        plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
        test: { name: "worker", include: ["test/worker/**/*.test.ts"] },
      },
    ],
  },
});
