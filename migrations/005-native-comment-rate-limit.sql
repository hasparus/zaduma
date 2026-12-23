CREATE TABLE native_comment_submissions (
  comment_id TEXT PRIMARY KEY NOT NULL,
  bucket TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX native_comment_submissions_bucket
  ON native_comment_submissions (bucket, expires_at);
CREATE INDEX native_comment_submissions_expiry
  ON native_comment_submissions (expires_at);
