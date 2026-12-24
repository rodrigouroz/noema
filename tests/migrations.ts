import { readdirSync, readFileSync } from "node:fs";

// The two suites create 0001 separately so the sync suite can exercise
// upgrades from real legacy rows, including the original upvote trigger.
export async function upgradeSchema(DB: D1Database) {
  for (const file of readdirSync("migrations")
    .filter((name) => /^\d+_.*\.sql$/.test(name) && name !== "0001_init.sql")
    .sort()) {
    for (const statement of readFileSync("migrations/" + file, "utf8")
      .trim()
      .split(/;\s*/)
      .filter(Boolean)) {
      await DB.prepare(statement).run();
    }
  }
}
