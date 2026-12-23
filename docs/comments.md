# Comments and Webmentions

1. Set `SITE_URL` in [`src/lib/siteMeta.tsx`](../src/lib/siteMeta.tsx) to your
   production URL.
2. Create a Turso database and set `COMMENTS_DATABASE_URL` and
   `COMMENTS_DATABASE_AUTH_TOKEN` in Vercel Production. The token must have
   write access. Use the URL Turso gives you: `turso://` for Turso Database
   or `libsql://` for libSQL. Add both values under the same names as GitHub
   Actions repository secrets. Production migrations need the token because
   Vercel redacts sensitive values on pull.
3. Deploy from `main` through GitHub Actions. The deployment applies pending
   [SQL migrations](../migrations/) before publishing the new build and records
   each migration for future deploys. A database whose schema matches the
   previous manual setup is adopted in place.
4. Try `/features/comments/` on the deployed site. To open another published,
   listed post for comments, add `comments: true` to its frontmatter.

To hide a comment and its replies, change the comment's `status` to `hidden` in
Turso. Change it back to `visible` to restore it.

## Send Webmentions

The workflow uses both repository secrets. It scans after production deploys
and retries hourly. Run
`gh workflow run webmentions.yml --ref main` to scan now. Failed deliveries
remain on their existing retry schedule.

## Preview smoke test

Configure a disposable Turso database for the PR branch in Vercel Preview. With
its credentials in your local process environment, run
`node .github/scripts/migrate-comments.mjs` to initialize it.

With the Vercel CLI signed in and Playwright Chromium installed, pass the unique
Preview URL to `node .github/scripts/smoke-comments.mjs "$PREVIEW_URL"`. Supply
the migrated disposable Turso database's `COMMENTS_DATABASE_URL` and
`COMMENTS_DATABASE_AUTH_TOKEN` through the process environment. The smoke test
checks the deployment and database before posting, then verifies persistence
after reload and removes its test rows.
