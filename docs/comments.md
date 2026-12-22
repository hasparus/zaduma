# Comments and Webmentions

1. Set `SITE_URL` in [`src/lib/siteMeta.tsx`](../src/lib/siteMeta.tsx) to your production URL.
2. In Turso, run the SQL files in [`migrations/`](../migrations/) in filename order. Skip any you've already run.
3. In Vercel Production, set `COMMENTS_DATABASE_URL` and `COMMENTS_DATABASE_AUTH_TOKEN` for that database. Redeploy.
4. Try `/features/comments/` on the deployed site. To open another published, listed post for comments, add `comments: true` to its frontmatter.

To hide a comment and its replies, change the comment's `status` to `hidden` in Turso. Change it back to `visible` to restore it.

## Send Webmentions

Add both Turso credentials under the same names as GitHub Actions repository secrets. The workflow scans after production deploys and retries hourly. Run `gh workflow run webmentions.yml --ref main` to scan now.

## Preview smoke test

With the Vercel CLI signed in and Playwright Chromium installed, pass the unique
Preview URL to `node .github/scripts/smoke-comments.mjs "$PREVIEW_URL"`. Supply
the migrated disposable Turso database's `COMMENTS_DATABASE_URL` and
`COMMENTS_DATABASE_AUTH_TOKEN` through the process environment. The smoke test
checks the deployment and database before posting, then verifies persistence
after reload and removes its test rows.
