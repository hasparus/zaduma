import type { APIRoute } from "astro";
import { COMMENTS_ENABLED } from "astro:env/server";

import { articleUrl } from "../lib/comments/urls";
import { visiblePosts } from "../lib/posts";
import { SITE_URL } from "../lib/siteMeta";

export const GET: APIRoute = () => {
  const headers = { "Content-Type": "text/plain; charset=utf-8" };
  if (COMMENTS_ENABLED !== "true")
    return new Response("# Webmentions disabled\n", { headers });

  const sources = visiblePosts
    .filter(({ frontmatter }) => !frontmatter.hidden && !frontmatter.draft)
    .map(({ frontmatter }) => articleUrl(SITE_URL, frontmatter.path));
  return new Response(
    ["# Zaduma Webmention sources", ...sources].join("\n") + "\n",
    { headers },
  );
};
