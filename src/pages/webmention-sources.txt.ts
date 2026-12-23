import type { APIRoute } from "astro";

import { commentsConfigured } from "../lib/comments/availability";
import { articleUrl } from "../lib/comments/urls";
import { discussionPosts } from "../lib/comments/postCatalog";
import { SITE_URL } from "../lib/siteMeta";

export const GET: APIRoute = () => {
  const headers = { "Content-Type": "text/plain; charset=utf-8" };
  if (!commentsConfigured)
    return new Response("# Webmentions disabled\n", { headers });

  const sources = [...discussionPosts].flatMap(([path, post]) =>
    post.sendsWebmentions ? [articleUrl(SITE_URL, path)] : [],
  );
  return new Response(
    ["# Zaduma Webmention sources", ...sources].join("\n") + "\n",
    { headers },
  );
};
