// npx tsx scripts/bench-two-stage.ts /path/to/noema-kai58
import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { candidates, loadWindow } from "../src/pipeline/two-stage";
import { pipelineLease } from "../src/pipeline/lease";
import type { Env } from "../src/env";

const dir = process.argv[2];
const { dim, texts, textsByVariant } = JSON.parse(
  readFileSync(dir + "/embeddings-content-index.json", "utf8"),
);
const bytes = readFileSync(dir + "/embeddings-content.f32");
const vectors = new Float32Array(
  bytes.buffer,
  bytes.byteOffset,
  bytes.length / 4,
);
const articles = JSON.parse(
  readFileSync(dir + "/unified-corpus-excerpt.json", "utf8"),
);
const proxy = await getPlatformProxy<Env>({ persist: false });
try {
  const db = proxy.env.DB;
  const lease = pipelineLease(db, "bench");
  const { sql } = lease;
  const now = Date.now();
  for (const stmt of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/))
    await sql(stmt).run();
  for (const file of [
    "0002_pipeline_sync",
    "0003_embedding_version",
    "0004_article_embedding",
    "0005_cluster_decisions",
  ]) {
    const statements = readFileSync("migrations/" + file + ".sql", "utf8")
      .split(/;\s*/)
      .filter(Boolean);
    for (const stmt of statements) await sql(stmt).run();
  }
  await sql(
    "INSERT INTO sources VALUES('s','example','example','[]',1,0,1,0)",
  ).run();
  for (let start = 0; start < 1500; start += 25) {
    const batch = [];
    for (let i = start; i < start + 25; i++) {
      const id = String(i),
        j = i % articles.length,
        a = articles[j];
      const k = texts.indexOf(textsByVariant.titleExcClean[j]);
      if (k < 0) throw Error("Missing vector");
      const embedding = JSON.stringify(
        Array.from(vectors.subarray(k * dim, (k + 1) * dim)),
      );
      batch.push(
        sql(
          "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at,is_hard_news,embedding_version,embedding) VALUES(?,'s',?,?,?,?,?,?,?,1,4,?)",
          id,
          id,
          id,
          id,
          a.title,
          a.description ?? "",
          now - Math.floor(i / 150),
          now,
          embedding,
        ),
        sql(
          "INSERT INTO clusters(id,canonical_headline,first_seen_at,updated_at,source_count) VALUES(?,'example',?,?,1)",
          id,
          now,
          now,
        ),
        sql(
          "INSERT INTO cluster_articles(cluster_id,article_id) VALUES(?,?)",
          id,
          id,
        ),
      );
    }
    await db.batch(batch);
  }
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    const { members, reads, pages } = await loadWindow(
      lease,
      now,
      true,
      () => true,
    );
    const loaded = performance.now();
    let hits = 0;
    for (const a of members.slice(0, 80)) {
      const list = candidates(members, a.vector);
      if (!list.some((h) => h.id === a.id)) throw Error("Missing self");
      hits += list.length;
    }
    const end = performance.now();
    if (new Set(members.map((a) => a.id)).size !== 1500)
      throw Error("Incomplete window");
    console.log({
      loadMs: Math.round(loaded - t),
      search80Ms: Math.round(end - loaded),
      pages,
      reads,
      hits,
      bytes: members.length * dim * 4,
    });
  }
} finally {
  await proxy.dispose();
}
