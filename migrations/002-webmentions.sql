ALTER TABLE comments ADD COLUMN source_url TEXT;
ALTER TABLE comments ADD COLUMN target_url TEXT;
ALTER TABLE comments ADD COLUMN author_url TEXT;
ALTER TABLE comments ADD COLUMN kind TEXT NOT NULL DEFAULT 'reply'
  CHECK (kind IN ('reply', 'mention', 'like', 'repost'));
ALTER TABLE comments ADD COLUMN source_available INTEGER NOT NULL DEFAULT 1
  CHECK (source_available IN (0, 1));
ALTER TABLE comments ADD COLUMN checked_at INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX comments_source_target ON comments (source_url, target_url);

CREATE TABLE webmention_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  window INTEGER NOT NULL,
  requests INTEGER NOT NULL
);

CREATE TABLE webmention_deliveries (
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  revision TEXT NOT NULL,
  processed_revision TEXT,
  notified INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source, target)
);

CREATE INDEX webmention_delivery_due ON webmention_deliveries (next_attempt_at);

CREATE TABLE webmention_sources (
  url TEXT PRIMARY KEY NOT NULL,
  checked_at INTEGER NOT NULL
);
