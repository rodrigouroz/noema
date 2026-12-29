import { execFileSync, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = process.env.E2E_PORT ?? "8799";
const STATE_DIR = path.join(
  ROOT,
  ".wrangler",
  PORT === "8799" ? "e2e-state" : `e2e-state-${PORT}`,
);
const SEED_SQL = path.join(ROOT, "e2e", "seed.sql");

function run(cmd, args) {
  execFileSync(cmd, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
    },
  });
}

// 1. Build the Phase 1 client bundle
run("npm", ["run", "build"]);

// 2. Wipe local E2E D1 state for deterministic runs
rmSync(STATE_DIR, { recursive: true, force: true });

// 3. Apply D1 migrations to the isolated local E2E state
run("npx", [
  "wrangler",
  "d1",
  "migrations",
  "apply",
  "DB",
  "--local",
  "-c",
  "wrangler.phase1.toml",
  "--persist-to",
  STATE_DIR,
]);

// 4. Seed deterministic fixture data
run("npx", [
  "wrangler",
  "d1",
  "execute",
  "DB",
  "--local",
  "-c",
  "wrangler.phase1.toml",
  "--persist-to",
  STATE_DIR,
  "--file",
  SEED_SQL,
]);

// 5. Start local Worker (never production or staging)
const worker = spawn(
  "npx",
  [
    "wrangler",
    "dev",
    "--local",
    "-c",
    "wrangler.phase1.toml",
    "--port",
    PORT,
    "--persist-to",
    STATE_DIR,
  ],
  {
    cwd: ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: "false",
    },
  },
);

const shutdown = (signal) => {
  if (!worker.killed) {
    worker.kill(signal);
  }
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

worker.on("exit", (code, signal) => {
  if (signal) {
    process.exit(0);
  }
  process.exit(code ?? 0);
});
