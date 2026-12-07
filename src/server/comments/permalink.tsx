import type { Client } from "@libsql/client";

import { articleUrl, commentIdPattern } from "../../lib/comments/urls";

import { escapeHtml, visibleComment } from "./store";

export async function commentPermalink(
  request: Request,
  db: Client,
  posts: ReadonlySet<string>,
  site: string,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: "GET, HEAD" },
    });
  }
  const url = new URL(request.url);
  const id =
    url.searchParams.get("id") ??
    /^\/comments\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  const entry =
    id && commentIdPattern.test(id)
      ? await visibleComment(db, id, posts, site)
      : undefined;
  if (!entry) return new Response(null, { status: 404, headers });

  const { comment, postPath } = entry;
  const name = escapeHtml(comment.name);
  const source = escapeHtml(comment.sourceUrl);
  const target = escapeHtml(comment.targetUrl);
  const published = escapeHtml(comment.createdAt);
  const endpoint = new URL("/api/webmention", site).href;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comment by ${name}</title><link rel="canonical" href="${source}"><link rel="webmention" href="${escapeHtml(endpoint)}">
<style>
html{color-scheme:light dark}body{max-width:43rem;margin:3rem auto;padding:0 1rem;font:1rem/1.5 Georgia,serif;overflow-wrap:anywhere}
h1{font-size:1.15rem}pre{white-space:pre-wrap}a{color:inherit;text-underline-offset:.2em}
</style></head>
<body><main><article class="h-entry">
<h1>Comment by <span class="p-author">${name}</span></h1>
<p><a class="u-url" href="${source}"><time class="dt-published" datetime="${published}">${published.slice(0, 10)}</time></a>
 · <a class="u-in-reply-to" href="${target}">In reply to</a></p>
<div class="e-content" data-webmention-content>${comment.html}</div>
</article><p><a href="${escapeHtml(articleUrl(site, postPath))}#post-comments-title">View discussion</a></p></main></body></html>`;
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      ...headers,
      "Content-Type": "text/html; charset=utf-8",
      Link: `<${endpoint}>; rel="webmention"`,
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}
