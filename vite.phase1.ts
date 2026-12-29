import { defineConfig } from "vite";
export default defineConfig({
  root: "client/phase1",
  publicDir: "../../public",
  build: {
    outDir: "../../dist/phase1",
    emptyOutDir: true,
    lib: {
      entry: "app.ts",
      formats: ["iife"],
      name: "Noema",
      fileName: () => "app.js",
    },
  },
});
