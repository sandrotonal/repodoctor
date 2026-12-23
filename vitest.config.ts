import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts", "src/lib.ts", "src/core/types.ts", "src/output/animate.ts"],
      thresholds: {
        lines: 85,
        functions: 90,
      },
    },
  },
});
