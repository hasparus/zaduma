import { createClient } from "@libsql/client/web";
import { resolve } from "node:path";

import { SITE_URL } from "../../lib/siteMeta";

import { listCommentablePosts } from "./allowedPosts";

interface Runtime {
  db: ReturnType<typeof createClient>;
  posts: Set<string>;
}

let configured: Runtime | undefined;

export async function withComments(
  request: Request,
  handle: (
    request: Request,
    db: Runtime["db"],
    posts: Runtime["posts"],
    site: string,
  ) => Promise<Response>,
): Promise<Response> {
  const {
    COMMENTS_ENABLED,
    COMMENTS_DATABASE_URL,
    COMMENTS_DATABASE_AUTH_TOKEN,
  } = process.env;
  const headers = { "Cache-Control": "no-store" };
  if (COMMENTS_ENABLED !== "true")
    return new Response(null, { status: 404, headers });

  if (COMMENTS_DATABASE_URL && COMMENTS_DATABASE_AUTH_TOKEN) {
    try {
      configured ??= {
        posts: listCommentablePosts(resolve(process.cwd(), "posts")),
        db: createClient({
          url: COMMENTS_DATABASE_URL,
          authToken: COMMENTS_DATABASE_AUTH_TOKEN,
        }),
      };
      return await handle(request, configured.db, configured.posts, SITE_URL);
    } catch (error) {
      // eslint-disable-next-line no-console -- Surface serverless errors in deployment logs.
      console.error("Comments request failed", error);
    }
  }
  return Response.json(
    { message: "Comments are temporarily unavailable." },
    { status: 503, headers },
  );
}
