import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: {
    alias: {
      "../../client/phase1/reader.css":
        process.cwd() + "/client/phase1/reader.css?raw",
    },
  },
  test: {
    css: { include: /reader\.css/ },
    env: {
      XDG_CONFIG_HOME: process.cwd() + "/.wrangler/test-config",
      WRANGLER_SEND_METRICS: "false",
    },
    include: ["tests/*.test.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
