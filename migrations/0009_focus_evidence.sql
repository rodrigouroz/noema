-- Recreate only the validation view in this migration transaction.
-- reader_editions still enforces every hold and never reads evaluations.
DROP VIEW IF EXISTS public_editions;
CREATE VIEW public_editions AS
SELECT e.cluster_id AS id,c.first_seen_at,c.votes_count,e.scope,e.version,e.source_count,
       e.published_at AS updated_at,e.content
FROM story_editions e JOIN clusters c ON c.id=e.cluster_id
WHERE c.source_count>=3
  AND json_type(e.content,'$.ledger') IS NULL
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
       OR COALESCE(json_extract(a.value,'$.focusEvidence.field'),'') NOT IN ('título','bajada','extracto')
       OR (e.version NOT LIKE 'v3.%' AND json_extract(a.value,'$.focusEvidence.field') IS NOT 'título')
       OR json_type(a.value,'$.focusEvidence.passage') IS NOT 'integer'
       OR json_extract(a.value,'$.focusEvidence.passage')<1
       OR json_extract(a.value,'$.focusEvidence.url') IS NOT json_extract(a.value,'$.url')
       OR json_type(a.value,'$.focusEvidence.phrase') IS NOT 'text'
       OR coalesce(length(trim(json_extract(a.value,'$.focusEvidence.phrase'))),0)=0
       OR json_type(a.value,'$.url') IS NOT 'text'
       OR NOT EXISTS (SELECT 1 FROM cluster_articles ca JOIN articles current ON current.id=ca.article_id
         WHERE ca.cluster_id=e.cluster_id AND current.url=json_extract(a.value,'$.url')
           AND current.title=json_extract(a.value,'$.title') AND current.source_id=json_extract(a.value,'$.source_id')
           AND instr(CASE json_extract(a.value,'$.focusEvidence.field')
             WHEN 'título' THEN current.title
             WHEN 'bajada' THEN current.description
             WHEN 'extracto' THEN current.excerpt
             END,json_extract(a.value,'$.focusEvidence.phrase'))>0))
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
