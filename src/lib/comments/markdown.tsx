import MarkdownIt from "markdown-it";

export const commentMarkdown = new MarkdownIt({
  html: false,
  breaks: true,
  linkify: true,
}).disable("table");

commentMarkdown.renderer.rules.image = (
  tokens,
  index,
  options,
  env,
  renderer,
) =>
  commentMarkdown.utils.escapeHtml(
    renderer.renderInlineAsText(tokens[index]?.children ?? [], options, env),
  );

commentMarkdown.renderer.rules.s_open = () => "<del>";
commentMarkdown.renderer.rules.s_close = () => "</del>";

for (const rule of ["heading_open", "heading_close"]) {
  commentMarkdown.renderer.rules[rule] = (
    tokens,
    index,
    options,
    _env,
    renderer,
  ) => {
    const token = tokens[index];
    if (!token) return "";
    token.tag = Number(token.tag.slice(1)) < 3 ? "h4" : "h5";
    return renderer.renderToken(tokens, index, options);
  };
}
