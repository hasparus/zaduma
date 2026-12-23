ALTER TABLE webmention_verifications ADD COLUMN generation TEXT NOT NULL DEFAULT '';
ALTER TABLE webmention_verifications ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;

CREATE INDEX webmention_verifications_expiry ON webmention_verifications (expires_at);
