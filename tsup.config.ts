import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/lib.ts"],
  format: ["esm"],
  target: "node18",
  platform: "node",
  dts: {
    entry: ["src/lib.ts"],
  },
  clean: true,
});
