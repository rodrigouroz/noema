import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    // Let jsdom own localStorage even when Node exposes an unconfigured global.
    execArgv: ["--no-experimental-webstorage"],
    env: {
      XDG_CONFIG_HOME: process.cwd() + "/.wrangler/test-config",
      WRANGLER_SEND_METRICS: "false",
    },
    include: ["tests/*.test.ts", "client/*.test.tsx"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
