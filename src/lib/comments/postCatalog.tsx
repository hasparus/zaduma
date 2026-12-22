import { visiblePosts } from "../posts";

import { commentsConfigured } from "./availability";
import { postAllowsComments } from "./config";

export const discussionPosts = new Map(
  visiblePosts.map(({ frontmatter }) => [
    frontmatter.path,
    {
      acceptsComments: commentsConfigured && postAllowsComments(frontmatter),
      sendsWebmentions:
        commentsConfigured && !frontmatter.hidden && !frontmatter.draft,
    },
  ]),
);
