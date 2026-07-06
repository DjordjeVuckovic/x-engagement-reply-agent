import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolve = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Resolve workspace packages to their TypeScript sources so tests run without a
// build step. Mirrors the `paths` mapping in tsconfig.base.json.
export default defineConfig({
  resolve: {
    alias: {
      "@chatot/shared": resolve("./packages/shared/src/index.ts"),
      "@chatot/core": resolve("./packages/core/src/index.ts"),
    },
  },
  test: {
    globals: false,
    environment: "node",
    include: ["packages/**/src/**/*.test.ts"],
    // Live-network smoke tests opt in via env flags and are excluded from CI.
    exclude: ["**/node_modules/**", "**/dist/**"],
    coverage: {
      provider: "v8",
      include: ["packages/**/src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/index.ts", "**/*.d.ts"],
    },
  },
});
