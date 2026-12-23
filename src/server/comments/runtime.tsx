import { readFileSync } from "node:fs";

import { SITE_URL } from "../../lib/siteMeta";

import { createCommentsClient } from "./client.mjs";
import type { Client } from "./database";

interface Runtime {
  db: Client;
  posts: Set<string>;
}

let configured: Runtime | undefined;

async function commentablePosts(request: Request, dev: boolean) {
  let catalog: unknown;
  if (dev) {
    // Vercel dev proxies this route to Astro. Only contact the local server.
    const url = new URL("/comments-catalog.json", request.url);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      throw new Error("The development catalog requires a local Astro server");
    const response = await fetch(url, { redirect: "error" });
    if (!response.ok) throw new Error("Could not load the development catalog");
    catalog = await response.json();
  } else {
    catalog = JSON.parse(readFileSync(".comments-catalog.json", "utf8"));
  }

  if (
    !Array.isArray(catalog) ||
    !catalog.every(
      (path: unknown) => typeof path === "string" && path.startsWith("/"),
    )
  )
    throw new Error("Invalid comments catalog");

  return new Set<string>(catalog);
}

export async function withComments(
  request: Request,
  handle: (
    request: Request,
    db: Runtime["db"],
    posts: Runtime["posts"],
    site: string,
  ) => Promise<Response>,
): Promise<Response> {
  const { COMMENTS_DATABASE_URL, COMMENTS_DATABASE_AUTH_TOKEN } = process.env;
  const headers = { "Cache-Control": "no-store" };
  if (!COMMENTS_DATABASE_URL || !COMMENTS_DATABASE_AUTH_TOKEN)
    return new Response(null, { status: 404, headers });

  try {
    const dev = process.env.VERCEL_ENV === "development";
    const runtime = (!dev && configured) || {
      posts: await commentablePosts(request, dev),
      db: createCommentsClient({
        url: COMMENTS_DATABASE_URL,
        authToken: COMMENTS_DATABASE_AUTH_TOKEN,
      }),
    };
    if (!dev) configured ??= runtime;
    try {
      return await handle(request, runtime.db, runtime.posts, SITE_URL);
    } finally {
      if (dev || runtime !== configured) runtime.db.close();
    }
  } catch (error) {
    // eslint-disable-next-line no-console -- Surface serverless errors in deployment logs.
    console.error("Comments request failed", error);
  }
  return Response.json(
    { message: "Comments are temporarily unavailable." },
    { status: 503, headers },
  );
}
