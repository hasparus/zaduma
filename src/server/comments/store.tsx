import type { Client, Row } from "@libsql/client";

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
const queueHasRoom = `(SELECT count(*) FROM comments
  WHERE post_path = :post AND status = 'pending' AND source_available = 1) < 100`;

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
  return result.rows.map((row) => publicComment(row, site));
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

export async function submitComment(
  db: Client,
  postPath: string,
  draft: CommentSubmission,
  site: string,
): Promise<"pending" | "missing-parent" | "queue-full" | "conflict"> {
  const result = await db.execute({
    sql:
      ancestors +
      `
    INSERT INTO comments (id, post_path, parent_id, name, body, target_url)
    SELECT :id, :post, :parent, :name, :body,
      COALESCE((SELECT source_url FROM comments WHERE id = :parent AND post_path = :post), :target)
    WHERE ${availableParent} AND ${queueHasRoom}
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
    },
  });
  if (result.rowsAffected === 1) return "pending";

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
      ? "pending"
      : "conflict";
  }

  const queue = await db.execute({
    sql: "SELECT count(*) AS pending FROM comments WHERE post_path = ? AND status = 'pending' AND source_available = 1",
    args: [postPath],
  });
  return Number(queue.rows[0]?.pending) >= 100
    ? "queue-full"
    : "missing-parent";
}

export async function startWebmentionVerification(
  db: Client,
  source: string,
  target: string,
): Promise<number> {
  const result = await db.execute({
    sql: `INSERT INTO webmention_verifications (source, target, request_version)
      VALUES (?, ?, 1)
      ON CONFLICT(source, target) DO UPDATE SET request_version = request_version + 1
      RETURNING request_version`,
    args: [source, target],
  });
  return Number(result.rows[0]!.request_version);
}

// Both statements run in the same write batch. An authoritative result owns
// the pair even when a withdrawal arrives before the first comment exists.
const applyVerification = `UPDATE webmention_verifications SET applied_version = :version
  WHERE source = :source AND target = :target AND applied_version < :version`;
const currentVerification = `EXISTS (
  SELECT 1 FROM webmention_verifications
  WHERE source = :source AND target = :target AND applied_version = :version
)`;

export async function saveWebmention(
  db: Client,
  source: string,
  target: LocalTarget,
  entry: ExternalInteraction,
  version: number,
): Promise<boolean> {
  const pair = { source, target: target.url, version };
  const [applied, saved] = await db.batch(
    [
      { sql: applyVerification, args: pair },
      {
        sql:
          ancestors +
          `
      INSERT INTO comments (
        id, post_path, parent_id, source_url, target_url, kind, name, author_url, body, created_at
      )
      SELECT :id, :post, :parent, :source, :target, :kind, :name, :author, :body,
        COALESCE(:published, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      WHERE ${currentVerification} AND ${availableParent} AND (${queueHasRoom} OR EXISTS (
        SELECT 1 FROM comments WHERE source_url = :source AND target_url = :target
      ))
      ON CONFLICT(source_url, target_url) DO UPDATE SET
        status = CASE
          WHEN comments.status = 'hidden' THEN 'hidden'
          WHEN comments.source_available = 0 OR comments.body != excluded.body
            OR comments.name != excluded.name OR comments.kind != excluded.kind
            OR comments.author_url IS NOT excluded.author_url
            OR (:published IS NOT NULL AND comments.created_at != :published)
          THEN 'pending'
          ELSE comments.status
        END,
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
  return applied?.rowsAffected === 0 || saved?.rowsAffected === 1;
}

export async function retractWebmention(
  db: Client,
  source: string,
  target: string,
  version: number,
): Promise<boolean> {
  const pair = { source, target, version };
  const [, withdrawn] = await db.batch(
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
  return withdrawn?.rowsAffected === 1;
}
