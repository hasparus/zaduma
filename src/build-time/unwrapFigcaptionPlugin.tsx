import type { Element, Root } from "hast";
import type { MdxJsxFlowElementHast } from "mdast-util-mdx-jsx";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

export const unwrapFigcaptionPlugin: Plugin<[], Root> = () => (tree) => {
  visit(tree, (node) => {
    if (node.type === "element" || node.type === "mdxJsxFlowElement") {
      unwrap(node);
    }
  });
};

function unwrap(node: Element | MdxJsxFlowElementHast) {
  const tag = node.type === "element" ? node.tagName : node.name;
  if (tag !== "figcaption" || node.children.length !== 1) return;

  const [child] = node.children;
  if (
    (child?.type === "element" && child.tagName === "p") ||
    (child?.type === "mdxJsxFlowElement" && child.name === "p")
  ) {
    node.children = child.children;
  }
}
