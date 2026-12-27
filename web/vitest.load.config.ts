import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Load tests (npm run test:load): a real local Postgres, fake Gmail and fake AI. Never in CI.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/empty.ts", import.meta.url)),
    },
  },
  test: { environment: "node", include: ["tests/load/**/*.load.ts"], setupFiles: ["tests/setup.ts"], testTimeout: 900_000, fileParallelism: false },
});
