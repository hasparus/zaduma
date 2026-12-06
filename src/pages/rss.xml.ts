import rss from "@astrojs/rss";
import type { APIRoute } from "astro";

import { visiblePosts as posts } from "../lib/posts";
import { SITE_BLURB, SITE_NAME } from "../lib/siteMeta";

export const GET: APIRoute = ({ site }) => {
  if (!site) {
    throw new Error("`site` must be set in astro.config for rss.xml");
  }

  return rss({
    title: SITE_NAME,
    description: SITE_BLURB,
    site,
    items: posts.map(({ frontmatter }) => ({
      title: frontmatter.title,
      link: frontmatter.path,
      pubDate: new Date(frontmatter.date),
    })),
  });
};
