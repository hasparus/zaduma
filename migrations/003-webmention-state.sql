CREATE TABLE webmention_verifications (
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  request_version INTEGER NOT NULL,
  applied_version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (source, target)
);

CREATE TABLE webmention_recipients (
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK (withdrawn IN (0, 1)),
  PRIMARY KEY (source, target, endpoint)
);
