import type { APIRoute } from "astro";

import { discussionPosts } from "../lib/comments/postCatalog";

export const GET: APIRoute = () =>
  Response.json(
    [...discussionPosts].flatMap(([path, post]) =>
      post.acceptsComments ? [path] : [],
    ),
  );
