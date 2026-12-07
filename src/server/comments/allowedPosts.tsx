import matter from "gray-matter";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { postPath } from "../../build-time/postPath";
import { postAllowsComments } from "../../lib/comments/config";

export function listCommentablePosts(postsDir: string): Set<string> {
  const allowed = new Set<string>();
  for (const relativePath of globSync("**/*.mdx", { cwd: postsDir })) {
    const file = join(postsDir, relativePath);
    const { data } = matter(readFileSync(file, "utf8"));
    if (
      postAllowsComments({
        ...(typeof data.comments === "boolean"
          ? { comments: data.comments }
          : {}),
        hidden: data.hidden === true,
        draft: data.draft === true,
      })
    ) {
      allowed.add(postPath(postsDir, file));
    }
  }
  return allowed;
}
