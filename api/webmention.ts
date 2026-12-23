import { receiveWebmention } from "../src/server/comments/receiveWebmention";
import { withComments } from "../src/server/comments/runtime";

// eslint-disable-next-line import-x/no-default-export -- Vercel uses the Web Standard default export
export default {
  fetch: (request: Request) => withComments(request, receiveWebmention),
};
