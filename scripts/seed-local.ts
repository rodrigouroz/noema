import { getPlatformProxy } from "wrangler";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { SOURCES } from "../src/sources/catalog";
import type { Env } from "../src/env";
import examples from "./examples.json";

const vars = ".dev.vars";
if (
  !existsSync(vars) ||
  !/^\s*VOTER_HASH_SALT[ \t]*=[ \t]*["']?[^\s"']+/m.test(
    readFileSync(vars, "utf8"),
  )
)
  appendFileSync(
    vars,
    "\nVOTER_HASH_SALT=" + randomBytes(32).toString("hex") + "\n",
    { mode: 0o600 },
  );

const proxy = await getPlatformProxy<Env>({ persist: true });
try {
  const { DB } = proxy.env;
  const statements = SOURCES.map((s) =>
    DB.prepare("INSERT OR IGNORE INTO sources VALUES (?,?,?,?,?,?,1,0)").bind(
      s.id,
      s.name,
      s.domain,
      JSON.stringify(s.feedUrls),
      s.pollIntervalMinutes,
      Number(s.paywallExcerptOnly),
    ),
  );
  for (const [i, row] of examples.entries()) {
    const id = "demo-" + row.id;
    const time = Date.now() - (20 + i * 45) * 60000;
    const articles = row.articles.map((a) => {
      const s = SOURCES.find((s) => s.name === a.name)!;
      return { ...a, source: s.id, url: "https://" + s.domain + "/#" + id };
    });
    const facts = row.facts.map((text, j) => ({
      text,
      urls: [
        articles[j % articles.length].url,
        articles[(j + 1) % articles.length].url,
      ],
    }));
    const claims = row.claims.map(({ source, claim, outlet }) => ({
      source,
      claim,
      sourceUrl: articles.find((a) => a.name === outlet)!.url,
    }));
    statements.push(
      DB.prepare(
        `INSERT INTO clusters(id,canonical_headline,shared_facts_json,attributed_claims_json,source_count,votes_count,status,first_seen_at,updated_at)
 VALUES(?,?,?,?,?,?,'ready',?,?) ON CONFLICT(id) DO UPDATE SET first_seen_at=excluded.first_seen_at,updated_at=excluded.updated_at`,
      ).bind(
        id,
        row.title,
        JSON.stringify(facts),
        JSON.stringify(claims),
        articles.length,
        row.votes,
        time,
        time,
      ),
    );
    for (const [j, a] of articles.entries()) {
      const key = id + "-" + a.source;
      statements.push(
        DB.prepare(
          `INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at,is_hard_news,vector_indexed)
 VALUES(?,?,?,?,?,?,?,?,1,1) ON CONFLICT(id) DO UPDATE SET published_at=excluded.published_at,fetched_at=excluded.fetched_at`,
        ).bind(
          key,
          a.source,
          a.url,
          a.url,
          key,
          a.title,
          time - j * 60000,
          time,
        ),
        DB.prepare(
          "INSERT OR IGNORE INTO cluster_articles(cluster_id,article_id,headline_tone) VALUES(?,?,?)",
        ).bind(id, key, a.tone),
      );
    }
  }
  await DB.batch(statements);
  console.log("Edición local cargada.");
} finally {
  await proxy.dispose();
}
