-- Additive: the previous Worker can continue using its own columns.
CREATE TABLE IF NOT EXISTS edition_jobs (
  cluster_id TEXT PRIMARY KEY REFERENCES clusters(id),
  revision INTEGER NOT NULL,
  scope TEXT NOT NULL,
  version TEXT NOT NULL,
  source_count INTEGER NOT NULL,
  queued_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  attempted_at INTEGER,
  state TEXT NOT NULL CHECK(state IN ('waiting','review','published')),
  rejections INTEGER NOT NULL DEFAULT 0,
  outages INTEGER NOT NULL DEFAULT 0,
  reason TEXT
);
CREATE INDEX IF NOT EXISTS editions_due ON edition_jobs(state,due_at,queued_at);

-- Only the entire approved edition replaces the previous one. Reader queries
-- never combine these frozen members with a newer working membership.
CREATE TABLE IF NOT EXISTS story_editions (
  cluster_id TEXT NOT NULL REFERENCES clusters(id),
  revision INTEGER NOT NULL,
  scope TEXT NOT NULL,
  version TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  source_count INTEGER NOT NULL CHECK(source_count>=3),
  content TEXT NOT NULL CHECK(json_valid(content)
    AND json_type(content,'$.headline') IS 'text'
    AND length(trim(json_extract(content,'$.headline')))>0
    AND json_type(content,'$.sharedFacts') IS 'array'
    AND json_array_length(content,'$.sharedFacts')>=1
    AND json_type(content,'$.attributedClaims') IS 'array'
    AND json_type(content,'$.articles') IS 'array'
    AND json_array_length(content,'$.articles')>=source_count),
  PRIMARY KEY (cluster_id,scope)
);
CREATE INDEX IF NOT EXISTS editions_date ON story_editions(scope,published_at);

-- Defense in depth for both readers. An interrupted import or a malformed
-- snapshot is never eligible as a partially rendered story.
CREATE VIEW IF NOT EXISTS public_editions AS
SELECT e.cluster_id AS id,c.first_seen_at,c.votes_count,e.scope,e.version,e.source_count,
       e.published_at AS updated_at,e.content
FROM story_editions e JOIN clusters c ON c.id=e.cluster_id
WHERE c.source_count>=3
  AND (SELECT count(DISTINCT json_extract(a.value,'$.url'))
      FROM json_each(e.content,'$.articles') a)=json_array_length(e.content,'$.articles')
  AND (SELECT count(DISTINCT json_extract(a.value,'$.source_id'))
      FROM json_each(e.content,'$.articles') a)=e.source_count
  AND NOT EXISTS (SELECT 1 FROM json_each(e.content,'$.articles') a
    WHERE coalesce(length(trim(json_extract(a.value,'$.title'))),0)=0
       OR coalesce(length(trim(json_extract(a.value,'$.name'))),0)=0
       OR coalesce(length(trim(json_extract(a.value,'$.focus'))),0)=0
       OR json_type(a.value,'$.origin') IS NOT 'integer' OR json_extract(a.value,'$.origin')<1
       OR json_type(a.value,'$.published_at') IS NOT 'integer'
       OR json_extract(a.value,'$.focusEvidence.field') IS NOT 'título'
       OR json_type(a.value,'$.focusEvidence.passage') IS NOT 'integer'
       OR json_extract(a.value,'$.focusEvidence.passage')<1
       OR json_extract(a.value,'$.focusEvidence.url') IS NOT json_extract(a.value,'$.url')
       OR coalesce(length(json_extract(a.value,'$.focusEvidence.phrase')),0)=0
       OR instr(json_extract(a.value,'$.title'),json_extract(a.value,'$.focusEvidence.phrase'))=0
       OR json_type(a.value,'$.url') IS NOT 'text'
       OR NOT EXISTS (SELECT 1 FROM cluster_articles ca JOIN articles current ON current.id=ca.article_id
         WHERE ca.cluster_id=e.cluster_id AND current.url=json_extract(a.value,'$.url')
           AND current.title=json_extract(a.value,'$.title') AND current.source_id=json_extract(a.value,'$.source_id')))
  AND NOT EXISTS (SELECT 1 FROM json_each(e.content,'$.sharedFacts') f
    WHERE coalesce(length(trim(json_extract(f.value,'$.text'))),0)=0
       OR coalesce(json_array_length(f.value,'$.evidence'),0)<2
       OR (SELECT count(DISTINCT json_extract(member.value,'$.source_id'))
           FROM json_each(f.value,'$.evidence') ref JOIN json_each(e.content,'$.articles') member
             ON json_extract(member.value,'$.url')=json_extract(ref.value,'$.url'))
          <>json_array_length(f.value,'$.evidence')
       OR json_array_length(f.value,'$.urls') IS NOT json_array_length(f.value,'$.evidence')
       OR (SELECT count(DISTINCT json_extract(member.value,'$.origin'))
           FROM json_each(f.value,'$.evidence') ref JOIN json_each(e.content,'$.articles') member
             ON json_extract(member.value,'$.url')=json_extract(ref.value,'$.url')
           WHERE json_type(ref.value,'$.passage')='integer' AND json_extract(ref.value,'$.passage')>0
             AND json_extract(ref.value,'$.field') IN ('título','bajada','extracto')
             AND json_extract(ref.value,'$.url')=json_extract(f.value,'$.urls['||ref.key||']'))
          <>json_array_length(f.value,'$.evidence'))
  AND (SELECT count(*) FROM json_each(e.content,'$.attributedClaims') v
       WHERE json_extract(v.value,'$.kind')='discrepancia') IN (0,2)
  AND NOT EXISTS (SELECT 1 FROM json_each(e.content,'$.attributedClaims') v
    WHERE coalesce(length(trim(json_extract(v.value,'$.claim'))),0)=0
       OR coalesce(length(trim(json_extract(v.value,'$.source'))),0)=0
       OR coalesce(json_extract(v.value,'$.kind'),'') NOT IN ('dato','declaracion','pronostico','discrepancia')
       OR coalesce(json_extract(v.value,'$.evidence.field'),'') NOT IN ('título','bajada','extracto')
       OR json_type(v.value,'$.evidence.passage') IS NOT 'integer'
       OR json_extract(v.value,'$.evidence.passage')<1
       OR json_type(v.value,'$.sourceUrl') IS NOT 'text'
       OR json_extract(v.value,'$.sourceUrl') IS NOT json_extract(v.value,'$.evidence.url')
       OR NOT EXISTS (SELECT 1 FROM json_each(e.content,'$.articles') a
           WHERE json_extract(a.value,'$.url')=json_extract(v.value,'$.sourceUrl')));

CREATE TABLE IF NOT EXISTS article_retries (
  article_id TEXT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pipeline_diagnostics (
  run_id TEXT PRIMARY KEY REFERENCES pipeline_runs(id) ON DELETE CASCADE,
  trace TEXT NOT NULL CHECK(json_valid(trace))
);
