import type { Root } from "hast";
import type { MdxJsxFlowElementHast } from "mdast-util-mdx-jsx";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";

const INTERACTIVE_WRAPPERS = new Set(["a", "Link", "button"]);

export const markLinkedImagesPlugin: Plugin<[], Root> = () => (tree) => {
  visit(tree, (node) => {
    if (!isInteractiveWrapper(node)) return;
    visit(node, "element", (child) => {
      if (child.tagName === "img") child.properties["data-linked-image"] = "";
    });
  });
};

function isInteractiveWrapper(node: Root["children"][number] | Root) {
  if (node.type === "element") return INTERACTIVE_WRAPPERS.has(node.tagName);
  if (node.type !== "mdxJsxFlowElement" && node.type !== "mdxJsxTextElement")
    return false;
  const name: MdxJsxFlowElementHast["name"] = node.name;
  return name !== null && INTERACTIVE_WRAPPERS.has(name);
}
