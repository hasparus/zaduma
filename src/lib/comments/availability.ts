import {
  COMMENTS_DATABASE_AUTH_TOKEN,
  COMMENTS_DATABASE_URL,
} from "astro:env/server";

export const commentsConfigured = Boolean(
  COMMENTS_DATABASE_URL && COMMENTS_DATABASE_AUTH_TOKEN,
);
