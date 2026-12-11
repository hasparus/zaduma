CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY NOT NULL,
  post_path TEXT NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'visible', 'hidden')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (post_path, id),
  FOREIGN KEY (post_path, parent_id) REFERENCES comments (post_path, id)
);

CREATE INDEX IF NOT EXISTS comments_thread_children
  ON comments (post_path, parent_id, status, created_at, id);

CREATE INDEX IF NOT EXISTS comments_pending
  ON comments (post_path, status, created_at);
