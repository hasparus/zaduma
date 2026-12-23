import { handleComments } from "../src/server/comments/handler";
import { withComments } from "../src/server/comments/runtime";

// eslint-disable-next-line import-x/no-default-export -- Vercel uses the Web Standard default export
export default {
  fetch: (request: Request) => {
    const trustedAddress =
      process.env.VERCEL === "1"
        ? request.headers.get("x-vercel-forwarded-for")
        : null;
    return withComments(request, (input, db, posts, site) =>
      handleComments(input, db, posts, site, { trustedAddress }),
    );
  },
};
