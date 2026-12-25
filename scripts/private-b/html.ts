import {
  parse,
  parseFragment,
  type DefaultTreeAdapterMap as Tree,
} from "parse5";

export type Node = Tree["node"];
export type Element = Tree["element"];
export function attr(el: Element, key: string) {
  return el.attrs.find((a) => a.name === key)?.value ?? "";
}
export function elements(root: Node) {
  const nodes: Element[] = [];
  const stack: [Node, number][] = [[root, 0]];
  let visited = 0;
  while (stack.length) {
    const [node, depth] = stack.pop()!;
    if (++visited > 140000 || depth > 180) throw Error("HTML structure limit");
    if ("tagName" in node) nodes.push(node);
    if ("childNodes" in node)
      for (let i = node.childNodes.length - 1; i >= 0; i--)
        stack.push([node.childNodes[i], depth + 1]);
  }
  return nodes;
}
export function document(html: string) {
  if (html.length > 3 * 1024 ** 2) throw Error("HTML size limit");
  const tree = parse(html);
  return { tree, nodes: elements(tree) };
}
export const spaces = (value: string) => value.replace(/\s+/g, " ").trim();
const skip = new Set([
  "iframe",
  "svg",
  "math",
  "form",
  "button",
  "noscript",
  "picture",
  "style",
  "template",
  "script",
  "aside",
  "nav",
  "footer",
  "figure",
  "figcaption",
  "audio",
  "video",
  "dialog",
  "menu",
]);
export function hidden(node: Element) {
  return (
    skip.has(node.tagName) ||
    node.attrs.some(
      (a) =>
        a.name === "hidden" ||
        a.name === "inert" ||
        (a.name === "aria-hidden" && a.value === "true") ||
        (a.name === "style" &&
          /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:;|$))/i.test(
            a.value,
          )),
    )
  );
}
export function text(node: Node, raw = false): string {
  if ("value" in node) return node.value;
  if (!("childNodes" in node)) return "";
  if ("tagName" in node) {
    if (!raw && hidden(node)) return " ";
    if (node.tagName === "br") return " ";
  }
  const combined = node.childNodes.map((n) => text(n, raw)).join("");
  return "tagName" in node &&
    [
      "p",
      "li",
      "section",
      "div",
      "h1",
      "h2",
      "h3",
      "h4",
      "blockquote",
    ].includes(node.tagName)
    ? combined + " "
    : combined;
}
export function plain(html: string) {
  if (html.length > 250000) throw Error("Field limit");
  if (!/<[a-z!/]/i.test(html)) return spaces(html);
  const root = parseFragment(html);
  elements(root);
  return spaces(text(root));
}
export function ancestors(n: Element) {
  const result: Element[] = [];
  for (
    let parent = n.parentNode;
    parent && "tagName" in parent;
    parent = parent.parentNode
  )
    result.push(parent);
  return result;
}
