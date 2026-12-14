import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Separate from `npm test`: the eval calls the real model.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/empty.ts", import.meta.url)),
    },
  },
  test: { environment: "node", include: ["eval/**/*.eval.ts"], setupFiles: ["tests/setup.ts", "eval/setup.ts"] },
});
