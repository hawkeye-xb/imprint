import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "src/cli.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  clean: true,
  minify: false,
  sourcemap: false,
  dts: false,
  splitting: false,
  bundle: true,
  banner: {
    js: "#!/usr/bin/env node",
  },
});
