import { createClient } from "@libsql/client/web";

import { SITE_URL } from "../../lib/siteMeta";

import {
  deliverWebmentions,
  scanWebmentionSources,
} from "./deliverWebmentions";
import {
  expireNativeCommentSubmissions,
  expireWebmentionVerifications,
} from "./store";

async function sync(): Promise<void> {
  const env = process.env;
  const production =
    env.GITHUB_ACTIONS === "true" &&
    env.GITHUB_REF === "refs/heads/main" &&
    ["push", "workflow_dispatch", "schedule"].includes(
      env.GITHUB_EVENT_NAME ?? "",
    );
  if (!production) return;
  if (!env.COMMENTS_DATABASE_URL && !env.COMMENTS_DATABASE_AUTH_TOKEN) return;
  if (!env.COMMENTS_DATABASE_URL)
    throw new Error(
      "COMMENTS_DATABASE_URL is required for production Webmentions",
    );
  if (!env.COMMENTS_DATABASE_AUTH_TOKEN)
    throw new Error(
      "COMMENTS_DATABASE_AUTH_TOKEN is required for production Webmentions",
    );

  const db = createClient({
    url: env.COMMENTS_DATABASE_URL,
    authToken: env.COMMENTS_DATABASE_AUTH_TOKEN,
  });
  const site = new URL(SITE_URL);
  const report = (error: unknown) => {
    // eslint-disable-next-line no-console -- Keep delivery failures visible in the production job.
    console.warn(
      "Webmention will retry:",
      error instanceof Error ? error.message : "Unexpected error",
    );
  };
  try {
    await Promise.all([
      expireWebmentionVerifications(db),
      expireNativeCommentSubmissions(db),
    ]);
    await scanWebmentionSources(db, site, undefined, report);
    await deliverWebmentions(db, site, undefined, report);
  } finally {
    db.close();
  }
}

await sync();
