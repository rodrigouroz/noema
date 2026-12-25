import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collect, discover } from "./collect";
import {
  arms,
  fixture,
  fingerprint,
  trial,
  trialConfig,
  type Arm,
} from "./trial";
import { replay, session, provider, cost, type Capture } from "./provider";
import { hash } from "./transport";

const usage =
  "tsx scripts/private-b/cli.ts discover NEW_DIR SOURCE... | collect INPUT NEW_DIR | run INPUT NEW_DIR --private-flash [--selection] | replay INPUT RUN_DIR [--phase1|--selection]";
const [command, src, dest, ...rest] = process.argv.slice(2);
const root = fs.realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const parse = (file: string) => {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 12 * 1024 ** 2)
    throw Error("Invalid input size");
  return JSON.parse(fs.readFileSync(file, "utf8"));
};
function output(raw: string) {
  const absolute = path.resolve(raw);
  const parent = fs.realpathSync(path.dirname(absolute));
  if (parent === root || parent.startsWith(root + path.sep))
    throw Error("Use a new private folder outside the checkout");
  const dir = path.join(parent, path.basename(absolute));
  fs.mkdirSync(dir, { mode: 0o700 });
  return (name: string, data: unknown) =>
    fs.writeFileSync(
      path.join(dir, name),
      JSON.stringify(data, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
}
const load = (f: string) => {
  const items = parse(f);
  const rows = fixture
    .array()
    .min(1)
    .max(60)
    .parse(Array.isArray(items) ? items : items.groups);
  // macOS and Windows may treat case-only differences as the same capture file.
  if (new Set(rows.map((g) => g.id.toLowerCase())).size !== rows.length)
    throw Error("Duplicate cases");
  for (const row of rows) fingerprint(row, "media");
  return rows;
};
function recordName(id: string, arm: Arm) {
  return id + "-" + arm + ".json";
}
async function experiment() {
  const live = command === "run";
  // Historical validation is exclusively for offline reproductions. A capture
  // directory must explicitly agree on the validator, even on identical data.
  if (live && rest[0] !== "--private-flash") throw Error(usage);
  const flags = live ? rest.slice(1) : rest;
  const legacy = !live && flags[0] === "--phase1";
  const selection = flags[0] === "--selection";
  if (flags.length > 1 || (flags.length && !legacy && !selection))
    throw Error(usage);
  const mode = selection ? "selection" : legacy ? "phase1" : "current";
  const groups = load(src);
  const write = live ? output(dest) : undefined;
  const config = {
    ...trialConfig,
    ...(legacy ? { validator: "phase1" } : {}),
    ...(selection ? { version: "B-selection-1", validator: mode } : {}),
    digest: hash(JSON.stringify(groups)),
  };
  if (write) write("manifest.json", config);
  else assert.deepEqual(parse(path.join(dest, "manifest.json")), config);
  const request = live ? provider(session()) : undefined;
  let calls = 0,
    spent = 0;
  for (const group of groups) {
    const matched = new Map<string, Arm>();
    for (const arm of arms) {
      const inputHash = fingerprint(group, arm);
      const source = matched.get(inputHash);
      const name = recordName(group.id, arm);
      if (source) {
        const alias = { source, inputHash };
        if (write) write(name, alias);
        else assert.deepEqual(parse(path.join(dest, name)), alias);
        continue;
      }
      matched.set(inputHash, arm);
      if (write && request) {
        const captures: Capture[] = [];
        const run = request((row) => {
          captures.push(row);
          calls++;
          spent += cost(row);
        }, Date.now() + trialConfig.timeLimit);
        try {
          const { result, ms } = await trial(group, arm, run, mode);
          write(name, { inputHash, result, ms, captures });
        } catch (error) {
          write(name + ".incomplete", { inputHash, captures });
          throw error;
        }
        if (captures.some((c) => c.error && c.error !== "Truncated answer"))
          throw Error(
            "Capture preserved. Check the provider or run budget before a new trial.",
          );
      } else {
        const stored = parse(path.join(dest, name));
        assert.equal(stored.inputHash, inputHash);
        const r = replay(stored.captures);
        const { result } = await trial(group, arm, r.generate, mode);
        r.finish();
        assert.deepEqual(JSON.parse(JSON.stringify(result)), stored.result);
      }
    }
  }
  console.log(
    JSON.stringify({
      groups: groups.length,
      calls,
      neurons: spent,
      mode: command,
    }),
  );
}

async function main() {
  process.umask(0o077);
  if (!dest || !src) throw Error(usage);
  if (command === "discover") {
    const write = output(src);
    write("discovery.json", await discover([dest, ...rest]));
    return;
  }
  if (command === "collect") {
    if (rest.length) throw Error(usage);
    const items = load(src);
    const write = output(dest);
    write("collection.json", await collect(items));
    return;
  }
  if (command === "run" || command === "replay") {
    await experiment();
    return;
  }
  throw Error(usage);
}
main().catch((e) => {
  // Never emit a fixture, authorization headers or raw model output via process logs.
  console.error(
    e instanceof Error && e.message === usage
      ? usage
      : "Private evaluation failed. Review the local inputs, captures and session.",
  );
  process.exitCode = 1;
});
