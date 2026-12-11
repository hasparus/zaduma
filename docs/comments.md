# Comments and Webmentions

Set `COMMENTS_ENABLED=true` to enable the service. Add `comments: true` to a
published, listed post to show its discussion. Zaduma opts in only on the
[Comments demo](../posts/features/comments.mdx), which appears when the service
is enabled.

## Vercel and Turso

1. Set the canonical production origin in `src/lib/siteMeta.tsx`.
2. Apply the SQL files in `migrations/` in numeric order on Turso.
3. Set `COMMENTS_ENABLED=true`, `COMMENTS_DATABASE_URL`, and
   `COMMENTS_DATABASE_AUTH_TOKEN` in Vercel, then rebuild.

Guest comments and verified Webmentions appear immediately. To remove an entry
and hide its replies, set its `comments.status` to `hidden` in the Turso
console. Set it back to `visible` to restore it. A withdrawn Webmention also
needs a verified backlink before it can appear again. Native comments have
permalinks at `/comments/<id>`, and the Webmention endpoint is
`/api/webmention`.

Native comments and replies share a rolling limit of 10 new submissions per 15
minutes from the same IP address (IPv6 /64). Successful retries keep their
original submission ID and do not consume another slot.

## Outgoing Webmentions

Set the Actions repository variable `COMMENTS_ENABLED` to `true` and add
`COMMENTS_DATABASE_URL` and `COMMENTS_DATABASE_AUTH_TOKEN` as Actions secrets
for the production database. The production deployment and the hourly workflow
queue and retry delivery from the public canonical site. Outgoing discovery
includes published, listed articles even when their comments are disabled.

To scan past articles and process deliveries whose retry delays have elapsed,
run:

```sh
gh workflow run webmentions.yml --ref main
```
