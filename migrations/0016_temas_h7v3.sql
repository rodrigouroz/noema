CREATE TABLE temas (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','merged')),
  merged_into TEXT REFERENCES temas(id),
  first_published_at INTEGER NOT NULL,
  last_published_at INTEGER NOT NULL,
  last_hecho_at INTEGER NOT NULL,
  hecho_count INTEGER NOT NULL DEFAULT 0,
  para_entender_count INTEGER NOT NULL DEFAULT 0,
  outlet_count INTEGER NOT NULL DEFAULT 1,
  rank_score REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX temas_feed ON temas(status,last_hecho_at);

CREATE TABLE eventos (
  id TEXT PRIMARY KEY NOT NULL,
  tema_id TEXT NOT NULL REFERENCES temas(id),
  tipo TEXT NOT NULL DEFAULT 'hecho' CHECK(tipo IN ('hecho','para_entender')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','merged')),
  merged_into TEXT REFERENCES eventos(id),
  medoid_article_id TEXT NOT NULL,
  first_published_at INTEGER NOT NULL,
  last_published_at INTEGER NOT NULL,
  outlet_count INTEGER NOT NULL DEFAULT 1,
  card_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX eventos_tema ON eventos(tema_id,status,first_published_at);

CREATE TABLE evento_members (
  article_id TEXT PRIMARY KEY NOT NULL REFERENCES article_cards(article_id) ON DELETE CASCADE,
  evento_id TEXT NOT NULL REFERENCES eventos(id),
  tema_id TEXT NOT NULL REFERENCES temas(id),
  tipo TEXT NOT NULL CHECK(tipo IN ('hecho','para_entender')),
  assigned_by TEXT NOT NULL,
  sim_score REAL,
  assigned_at INTEGER NOT NULL
);
CREATE INDEX evento_notes ON evento_members(evento_id);
CREATE INDEX tema_notes ON evento_members(tema_id);

CREATE TABLE article_h7_embeddings (
  article_id TEXT PRIMARY KEY NOT NULL REFERENCES article_cards(article_id) ON DELETE CASCADE,
  bge_vec BLOB NOT NULL,
  qwen_vec BLOB NOT NULL,
  ficha TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE h7_decisions (
  key TEXT PRIMARY KEY NOT NULL,
  answer TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
