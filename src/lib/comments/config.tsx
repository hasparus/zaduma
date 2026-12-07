import type { PostFrontmatter } from "../../types";

export function postAllowsComments(
  post: Pick<PostFrontmatter, "comments" | "draft" | "hidden">,
): boolean {
  return !post.draft && !post.hidden && post.comments === true;
}

export const commentLimits = {
  name: 60,
  body: 1600,
} as const;

export type InteractionKind = "reply" | "mention" | "like" | "repost";

export interface PublicComment {
  id: string;
  sourceUrl: string;
  targetUrl: string;
  external: boolean;
  kind: InteractionKind;
  authorUrl: string | null;
  parentId: string | null;
  name: string;
  html: string;
  createdAt: string;
}
