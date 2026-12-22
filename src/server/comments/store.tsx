import type { Client, Row } from "./database";

import type { InteractionKind, PublicComment } from "../../lib/comments/config";
import { commentMarkdown } from "../../lib/comments/markdown";
import { articleUrl, commentUrl } from "../../lib/comments/urls";

export interface CommentSubmission {
  id: string;
  parentId: string | null;
  name: string;
  body: string;
}

export interface LocalTarget {
  postPath: string;
  parentId: string | null;
  url: string;
}

export interface ExternalInteraction {
  kind: InteractionKind;
  name: string;
  authorUrl: string | null;
  body: string;
  published: string | null;
}

const visibleTree = `WITH RECURSIVE visible AS (
  SELECT * FROM comments
  WHERE post_path = :post AND parent_id IS NULL AND status = 'visible' AND source_available = 1
  UNION ALL
  SELECT comment.* FROM comments AS comment JOIN visible ON comment.parent_id = visible.id
  WHERE comment.post_path = :post AND comment.status = 'visible' AND comment.source_available = 1
)`;

const ancestors = `WITH RECURSIVE ancestors AS (
  SELECT id, parent_id, status, source_available FROM comments WHERE post_path = :post AND id = :parent
  UNION ALL
  SELECT comment.id, comment.parent_id, comment.status, comment.source_available
  FROM comments AS comment JOIN ancestors ON comment.id = ancestors.parent_id
  WHERE comment.post_path = :post
)`;
const availableParent = `(:parent IS NULL OR (
  EXISTS (SELECT 1 FROM ancestors) AND
  NOT EXISTS (SELECT 1 FROM ancestors WHERE status != 'visible' OR source_available != 1)
))`;
export function escapeHtml(text: string): string {
  return commentMarkdown.utils.escapeHtml(text);
}

function publicComment(row: Row, site: string): PublicComment {
  const {
    id,
    parent_id: parentId,
    post_path: path,
    name,
    body,
    created_at: createdAt,
    source_url: source,
    target_url: target,
    author_url: author,
    kind,
  } = row;
  if (
    typeof id !== "string" ||
    (parentId !== null && typeof parentId !== "string") ||
    typeof path !== "string" ||
    typeof name !== "string" ||
    typeof body !== "string" ||
    typeof createdAt !== "string" ||
    (kind !== "reply" &&
      kind !== "mention" &&
      kind !== "like" &&
      kind !== "repost")
  ) {
    throw new Error("Invalid comment row");
  }

  return {
    id,
    parentId,
    name,
    createdAt,
    kind,
    external: typeof source === "string",
    sourceUrl: typeof source === "string" ? source : commentUrl(site, id),
    targetUrl:
      typeof target === "string"
        ? target
        : parentId
          ? commentUrl(site, parentId)
          : articleUrl(site, path),
    authorUrl: typeof author === "string" ? author : null,
    html:
      typeof source === "string"
        ? body
          ? "<p>" + escapeHtml(body).replaceAll("\n", "<br>") + "</p>"
          : ""
        : commentMarkdown.render(body),
  };
}

export async function listVisibleComments(
  db: Client,
  postPath: string,
  site: string,
): Promise<PublicComment[]> {
  const result = await db.execute({
    sql: visibleTree + " SELECT * FROM visible ORDER BY created_at, id",
    args: { post: postPath },
  });
  return result.rows.map((row: Row) => publicComment(row, site));
}

export async function visibleComment(
  db: Client,
  id: string,
  allowedPosts: ReadonlySet<string>,
  site: string,
): Promise<{ postPath: string; comment: PublicComment } | undefined> {
  const result = await db.execute({
    sql: "SELECT post_path FROM comments WHERE id = ? AND source_url IS NULL AND status = 'visible'",
    args: [id],
  });
  const post = result.rows[0]?.post_path;
  if (typeof post !== "string" || !allowedPosts.has(post)) return;
  const visible = await db.execute({
    sql:
      visibleTree +
      " SELECT * FROM visible WHERE id = :id AND source_url IS NULL",
    args: { post, id },
  });
  const row = visible.rows[0];
  return row
    ? { postPath: post, comment: publicComment(row, site) }
    : undefined;
}

const nativeSubmissionQuota = 10;
const nativeSubmissionWindow = 15 * 60 * 1000;
const deleteExpiredNativeSubmissions =
  "DELETE FROM native_comment_submissions WHERE expires_at <= ?";
const nativeSubmissionBudget =
  "FROM native_comment_submissions WHERE bucket = :bucket AND expires_at > :received";

export async function expireNativeCommentSubmissions(
  db: Client,
  now = Date.now(),
) {
  await db.execute({ sql: deleteExpiredNativeSubmissions, args: [now] });
}

export async function submitComment(
  db: Client,
  postPath: string,
  draft: CommentSubmission,
  site: string,
  bucket: string,
  received: number,
): Promise<"accepted" | "missing-parent" | "conflict" | { retryAt: number }> {
  const [, inserted, , limit] = await db.batch(
    [
      { sql: deleteExpiredNativeSubmissions, args: [received] },
      {
        sql:
          ancestors +
          `
    INSERT INTO comments (id, post_path, parent_id, name, body, status, target_url)
    SELECT :id, :post, :parent, :name, :body, 'visible',
      COALESCE((SELECT source_url FROM comments WHERE id = :parent AND post_path = :post), :target)
    WHERE ${availableParent}
      AND (SELECT count(*) ${nativeSubmissionBudget}) < :quota
    ON CONFLICT(id) DO NOTHING`,
        args: {
          post: postPath,
          id: draft.id,
          parent: draft.parentId,
          name: draft.name,
          body: draft.body,
          target: draft.parentId
            ? commentUrl(site, draft.parentId)
            : articleUrl(site, postPath),
          bucket,
          received,
          quota: nativeSubmissionQuota,
        },
      },
      {
        // Charge only a new comment inserted by the previous statement in this write batch.
        sql: `INSERT INTO native_comment_submissions (comment_id, bucket, expires_at)
          SELECT ?, ?, ? WHERE changes() = 1`,
        args: [draft.id, bucket, received + nativeSubmissionWindow],
      },
      {
        sql: `SELECT CASE WHEN count(*) >= :quota THEN min(expires_at) END AS retry_at ${nativeSubmissionBudget}`,
        args: { bucket, received, quota: nativeSubmissionQuota },
      },
    ],
    "write",
  );
  if (inserted?.rowsAffected === 1) return "accepted";

  const duplicates = await db.execute({
    sql: "SELECT post_path, parent_id, name, body, source_url FROM comments WHERE id = ?",
    args: [draft.id],
  });
  const existing = duplicates.rows[0];
  if (existing) {
    return existing.source_url === null &&
      existing.post_path === postPath &&
      existing.parent_id === draft.parentId &&
      existing.name === draft.name &&
      existing.body === draft.body
      ? "accepted"
      : "conflict";
  }

  const retryAt = limit?.rows[0]?.retry_at;
  return typeof retryAt === "number" ? { retryAt } : "missing-parent";
}

interface Verification {
  generation: string;
  version: number;
}

const deleteExpiredVerifications =
  "DELETE FROM webmention_verifications WHERE expires_at <= ?";

export async function expireWebmentionVerifications(
  db: Client,
  now = Date.now(),
) {
  await db.execute({ sql: deleteExpiredVerifications, args: [now] });
}

export async function startWebmentionVerification(
  db: Client,
  source: string,
  target: string,
  now: number,
): Promise<Verification> {
  const [, reservation] = await db.batch(
    [
      { sql: deleteExpiredVerifications, args: [now] },
      {
        sql: `INSERT INTO webmention_verifications (source, target, request_version, generation, expires_at)
          VALUES (?, ?, 1, ?, ?)
          ON CONFLICT(source, target) DO UPDATE SET request_version = request_version + 1,
            expires_at = max(expires_at, excluded.expires_at)
          RETURNING generation, request_version`,
        args: [source, target, crypto.randomUUID(), now + 86_400_000],
      },
    ],
    "write",
  );
  const row = reservation?.rows[0];
  if (
    typeof row?.generation !== "string" ||
    typeof row.request_version !== "number"
  )
    throw new Error("Could not reserve a Webmention verification");
  return { generation: row.generation, version: row.request_version };
}

// Both statements run in the same write batch. An authoritative result owns
// the pair even when a withdrawal arrives before the first comment exists.
// The generation prevents an expired request from matching a recreated pair.
const applyVerification = `UPDATE webmention_verifications SET applied_version = :version
  WHERE source = :source AND target = :target AND generation = :generation AND applied_version < :version`;
const currentVerification = `changes() = 1 AND EXISTS (
  SELECT 1 FROM webmention_verifications
  WHERE source = :source AND target = :target AND generation = :generation AND applied_version = :version
)`;

export async function saveWebmention(
  db: Client,
  source: string,
  target: LocalTarget,
  entry: ExternalInteraction,
  verification: Verification,
): Promise<"saved" | "superseded" | "unavailable"> {
  const pair = { source, target: target.url, ...verification };
  const [applied, saved] = await db.batch(
    [
      { sql: applyVerification, args: pair },
      {
        sql:
          ancestors +
          `
      INSERT INTO comments (
        id, post_path, parent_id, source_url, target_url, kind, name, author_url, body, status, created_at
      )
      SELECT :id, :post, :parent, :source, :target, :kind, :name, :author, :body, 'visible',
        COALESCE(:published, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      WHERE ${currentVerification} AND ${availableParent}
      ON CONFLICT(source_url, target_url) DO UPDATE SET
        name = excluded.name, body = excluded.body, kind = excluded.kind,
        author_url = excluded.author_url, created_at = COALESCE(:published, comments.created_at),
        source_available = 1`,
        args: {
          id: crypto.randomUUID(),
          post: target.postPath,
          parent: target.parentId,
          ...pair,
          kind: entry.kind,
          name: entry.name,
          author: entry.authorUrl,
          body: entry.body,
          published: entry.published,
        },
      },
    ],
    "write",
  );
  if (applied?.rowsAffected !== 1) return "superseded";
  return saved?.rowsAffected === 1 ? "saved" : "unavailable";
}

export async function retractWebmention(
  db: Client,
  source: string,
  target: string,
  verification: Verification,
): Promise<"withdrawn" | "superseded" | "unlinked"> {
  const pair = { source, target, ...verification };
  const [applied, withdrawn] = await db.batch(
    [
      { sql: applyVerification, args: pair },
      {
        sql: `UPDATE comments SET source_available = 0
        WHERE source_url = :source AND target_url = :target AND ${currentVerification}`,
        args: pair,
      },
    ],
    "write",
  );
  if (applied?.rowsAffected !== 1) return "superseded";
  return withdrawn?.rowsAffected === 1 ? "withdrawn" : "unlinked";
}
