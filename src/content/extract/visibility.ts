export function parentElementCrossingShadow(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  if (root.nodeType === 11 && "host" in root) {
    return (root as ShadowRoot).host;
  }
  return null;
}

const ZERO_CLIP_RE =
  /^rect\(\s*0(?:px)?\s*,?\s*0(?:px)?\s*,?\s*0(?:px)?\s*,?\s*0(?:px)?\s*\)$/i;
const SR_ONLY_CLASSES = [
  "sr-only",
  "visually-hidden",
  "visuallyhidden",
  "screen-reader-text",
] as const;

export function isAriaHidden(element: Element): boolean {
  return element.getAttribute("aria-hidden")?.toLowerCase() === "true";
}

function isSrOnly(element: Element): boolean {
  return (
    element.hasAttribute("class") &&
    SR_ONLY_CLASSES.some((cls) => element.classList.contains(cls))
  );
}

type ReadStyle = (key: keyof CSSStyleDeclaration) => string;

// A stylesheet can override inline declarations with !important. Detached
// documents and partial CSS implementations may lack individual properties.
function readStyle(element: Element): ReadStyle {
  const inline = (element as HTMLElement).style;
  let computed: CSSStyleDeclaration | undefined;
  try {
    computed = element.ownerDocument.defaultView?.getComputedStyle(element);
  } catch {
    // Fall back to the inline declaration.
  }
  return (key) => String(computed?.[key] || inline?.[key] || "");
}

function fullInset(path: string): boolean {
  const match = /^inset\(\s*([^()]+?)\s*\)$/i.exec(path);
  if (!match) return false;
  const [top = 0, right = top, bottom = top, left = right] = match[1]!
    .split(/\s+round\s+/i)[0]!
    .split(/\s+/)
    .map((v) => (v.endsWith("%") ? parseFloat(v) : 0));
  return top + bottom >= 100 || left + right >= 100;
}

function clipped(read: ReadStyle): boolean {
  return ZERO_CLIP_RE.test(read("clip").trim()) || fullInset(read("clipPath"));
}

function hiddenStyle(read: ReadStyle): boolean {
  const visibility = read("visibility");
  return (
    read("display") === "none" ||
    visibility === "hidden" ||
    visibility === "collapse" ||
    read("opacity") === "0" ||
    read("contentVisibility") === "hidden"
  );
}

const ZERO_LENGTH = /^0(?:\.0+)?(?:px|%)?$/;
function clipsOverflow(value: string): boolean {
  return value === "hidden" || value === "clip";
}

function collapsedOverflow(
  element: Element,
  read: ReadStyle,
  insideAria: boolean,
): boolean {
  const overflow = read("overflow");
  const x = clipsOverflow(read("overflowX") || overflow);
  const y = clipsOverflow(read("overflowY") || overflow);
  if (!x && !y) return false;
  if (
    x &&
    (ZERO_LENGTH.test(read("width")) || ZERO_LENGTH.test(read("maxWidth")))
  )
    return true;
  if (
    y &&
    (ZERO_LENGTH.test(read("height")) || ZERO_LENGTH.test(read("maxHeight")))
  )
    return true;
  if (onePixelHidden(read)) return true;

  // Only inspect descendant geometry in an ARIA subtree. The marked
  // container itself already has to pass hasContentBox.
  if (!insideAria) return false;
  const rect = element.getBoundingClientRect();
  return (x && rect.width === 0) || (y && rect.height === 0);
}

// Main-area scoring walks the same ordinary descendants for many candidates.
// Inline hiding hints need computed confirmation in case CSS overrides them.
export function isQuickHidden(
  element: Element,
  visible: (el: Element) => boolean,
): boolean {
  if (element.hasAttribute("hidden") || isSrOnly(element)) return true;
  if (!element.hasAttribute("style")) return false;
  const inline = (element as HTMLElement).style;
  if (!inline) return false;
  const read: ReadStyle = (key) => String(inline[key] || "");
  return (
    (hiddenStyle(read) ||
      clipped(read) ||
      collapsedOverflow(element, read, false)) &&
    !visible(element)
  );
}

// aria-hidden affects assistive technology, not rendering. Require evidence
// of a normal-flow content box on the marked node itself, never its children.
// Inline decorations can have large boxes too (e.g. blockified flex items).
const CONTENT_BOX =
  "html, body, main, article, section, aside, header, footer, div, p, h1, h2, h3, h4, h5, h6, " +
  "figure, figcaption, blockquote, pre, address, details, summary, ul, ol, li, dl, dt, dd, " +
  "table, caption, thead, tbody, tfoot, tr, th, td, [role='main'], [role='article']";
const DECORATION =
  "[class^='katex'], [class*=' katex'], [class*='MathJax'], .material-icons, .icon, .badge, [role='img']";
const INLINE_DECORATION =
  "span, i, b, em, strong, small, svg, use, path, img, br, hr, wbr";
const REVEAL_LANDMARK =
  "[role='dialog'], [role='navigation'], [role='main'], [role='article'], [aria-modal='true']";

export function shouldWatchHidden(element: Element): boolean {
  if (isSrOnly(element) || element.matches(DECORATION)) return false;
  // An icon remains decorative even if its current CSS also hides it.
  if (
    isAriaHidden(element) &&
    element.matches(INLINE_DECORATION) &&
    !element.matches(REVEAL_LANDMARK)
  ) return false;
  const read = readStyle(element);
  return !clipped(read) && !onePixelHidden(read);
}

function onePixelHidden(read: ReadStyle): boolean {
  return (
    clipsOverflow(read("overflow")) &&
    read("width") === "1px" &&
    read("height") === "1px"
  );
}

function hasContentBox(element: Element, read: ReadStyle): boolean {
  const display = read("display");
  const position = read("position");
  if (
    !element.matches(CONTENT_BOX) ||
    element.matches(DECORATION) ||
    display.startsWith("inline") ||
    display === "contents" ||
    position === "absolute" ||
    position === "fixed"
  )
    return false;

  const rect = element.getBoundingClientRect?.();
  return !!rect && rect.width > 1 && rect.height > 1;
}

// Slash alpha works across modern CSS color spaces. For comma syntax require
// four components: the last zero in rgb(255, 0, 0) is not an alpha channel.
const ZERO_ALPHA =
  /(?:\/|^(?:rgba?|hsla?)\([^,]+,[^,]+,[^,]+,)\s*[+-]?(?:0+(?:\.0*)?|\.0+)%?\s*\)$/i;
function transparent(value: string): boolean {
  return (
    /^(?:transparent|#[\da-f]{3}0|#[\da-f]{6}00)$/i.test(value) ||
    ZERO_ALPHA.test(value)
  );
}

// Obscuration blocks translation only across an aria-hidden boundary. Carry
// it through unmarked ancestors so filters above a marked paragraph count,
// without changing how ordinary unmarked prose is translated.
function obscured(read: ReadStyle): boolean {
  const filter = read("filter");
  return (
    /blur\(\s*(?!0(?:\.0+)?(?:px)?\))\S/i.test(filter) ||
    /opacity\(\s*(?:0+(?:\.0*)?|\.0+)%?\s*\)/i.test(filter) ||
    transparent(read("color")) ||
    transparent(read("webkitTextFillColor"))
  );
}

function browserHides(element: Element): boolean {
  try {
    return (
      element.checkVisibility?.({
        checkOpacity: true,
        checkVisibilityCSS: true,
      }) === false
    );
  } catch {
    // Older implementations may not support the options.
    return false;
  }
}

type Visibility = "visible" | "hidden" | "obscured" | "rendered-aria";

/** Cache only within one synchronous walk. Reveal observers need fresh layout. */
export function createVisibilityCheck(
  mode: "scan" | "sample",
): (element: Element) => boolean {
  const cache = new Map<Element, Visibility>();

  function inspect(element: Element, parent: Visibility): Visibility {
    if (parent === "hidden") return "hidden";
    if (mode === "scan" && element.classList.contains("imt-source-hidden"))
      return parent;
    if (element.hasAttribute("hidden")) return "hidden";

    const read = readStyle(element);
    if (isSrOnly(element) || clipped(read) || hiddenStyle(read))
      return "hidden";
    const marked = isAriaHidden(element);
    if (collapsedOverflow(element, read, parent === "rendered-aria" && !marked))
      return "hidden";

    // The closed picker hides both optgroup and option boxes, but the
    // option's own hidden declarations still take precedence.
    if (
      mode === "scan" &&
      (element.tagName === "OPTION" || element.tagName === "OPTGROUP") &&
      element.closest("select")
    ) {
      return marked ? "hidden" : parent;
    }
    // display:contents wrappers have no box but their children can render.
    if (
      (marked || mode === "scan") &&
      read("display") !== "contents" &&
      browserHides(element)
    ) {
      return "hidden";
    }

    // A blur can be applied on either side of the ARIA boundary.
    const masked = parent === "obscured" || obscured(read);
    if (marked || parent === "rendered-aria") {
      if (masked || (marked && !hasContentBox(element, read))) return "hidden";
      return "rendered-aria";
    }
    return masked ? "obscured" : "visible";
  }

  function visibility(element: Element): Visibility {
    const cached = cache.get(element);
    if (cached) return cached;
    const select =
      mode === "scan" && element.tagName === "OPTION"
        ? element.closest("select")
        : null;
    const parent = select ?? parentElementCrossingShadow(element);
    const state = inspect(element, parent ? visibility(parent) : "visible");
    cache.set(element, state);
    return state;
  }

  return (element) => visibility(element) !== "hidden";
}

export function isVisible(element: Element): boolean {
  return createVisibilityCheck("scan")(element);
}
