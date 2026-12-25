import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
import { SYNTHESIS_PROMPT_VERSION } from "./src/prompts/neutral-synthesis";

// A dated application build is independent of the editorial model and of
// the version that produced any particular story.
function revision() {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  try {
    if (!git("status", "--porcelain")) {
      const [commit, day] = git("show", "-s", "--format=%H %cs", "HEAD").split(
        " ",
      );
      return { version: "v" + day.replaceAll("-", "."), commit };
    }
  } catch {
    // Source archives and local previews may have no Git metadata.
  }
  return { version: null, commit: null };
}

const build = { ...revision(), editorial: SYNTHESIS_PROMPT_VERSION };
export default defineConfig({
  define: {
    "import.meta.env.NOEMA_VERSION": JSON.stringify(build.version),
    "import.meta.env.NOEMA_COMMIT": JSON.stringify(build.commit),
    "import.meta.env.NOEMA_EDITORIAL": JSON.stringify(build.editorial),
  },
  plugins: [
    tailwind(),
    {
      name: "noema-version",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "version.json",
          source: JSON.stringify(build),
        });
      },
    },
  ],
  build: { outDir: "dist/client" },
});
