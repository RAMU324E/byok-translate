const SVG_NS = "http://www.w3.org/2000/svg";

type AttrValue = string | number | boolean | null | undefined;
type Child = Node | string | null | undefined | false;

function applyAttrs(node: Element, attrs?: Record<string, AttrValue>): void {
  if (!attrs) return;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (value === true) {
      node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(value));
    }
  }
}

export function createStyleEl(cssText: string): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = cssText;
  return style;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, AttrValue>,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  applyAttrs(node, attrs);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

export function svgEl(
  tag: string,
  attrs?: Record<string, AttrValue>,
  ...children: Array<Node | null | undefined | false>
): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  applyAttrs(node, attrs);
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}
