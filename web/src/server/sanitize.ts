import "server-only";
import sanitizeHtml from "sanitize-html";

/**
 * Cleans email HTML for display. Scripts, forms, frames and event handlers are removed.
 * Remote images are still blocked separately by the viewer's Content-Security-Policy.
 *
 * D69: the email's own style sheet and classes are kept, as Gmail does, so newsletters can lay
 * themselves out for phones and hide their preview line. It is safe in Evok's viewer: the frame
 * runs no scripts, and its policy blocks any remote load a style sheet could make.
 */
export function sanitizeEmailHtml(html: string): string {
  return fixStyleSheets(sanitizeHtml(html, {
    // `style` is "vulnerable" only to a page that runs scripts or allows remote loads; ours does neither.
    allowVulnerableTags: true,
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      "style",
      "img", "font", "center", "span", "div", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
      "colgroup", "col", "caption", "u", "s", "small", "big", "sup", "sub", "hr", "br",
    ],
    allowedAttributes: {
      "*": ["style", "class", "id", "align", "valign", "width", "height", "bgcolor", "background", "color", "dir", "lang", "title"],
      a: ["href", "name", "target", "rel"],
      img: ["src", "alt", "width", "height", "border"],
      font: ["face", "size", "color"],
      td: ["colspan", "rowspan", "nowrap"],
      th: ["colspan", "rowspan", "nowrap"],
      table: ["border", "cellpadding", "cellspacing"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: ["http", "https", "data", "cid"] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
    },
  }));
}

/**
 * Tidies the style sheets the sanitiser let through. It escapes `<` and `>` inside them; `>` is
 * put back (CSS uses it, and it can't end a style block: only `</style` can, and `<` stays
 * escaped). And Evok shows every email on white, so an email's own dark-mode rules (white text)
 * must never apply: an unknown value makes that media query false, the way Gmail ignores them.
 */
function fixStyleSheets(html: string): string {
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open: string, css: string, close: string) =>
    open + css.replace(/&gt;/g, ">").replace(/prefers-color-scheme\s*:\s*dark/gi, "prefers-color-scheme: evok-light") + close,
  );
}

/** Plain-text preview for a card: tags stripped, quoted replies dropped, whitespace collapsed. */
export function toPreview(text: string | null, html: string | null, max = 240): string {
  let source = text;
  if (!source && html) source = sanitizeHtml(html.replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, "\n"), { allowedTags: [], allowedAttributes: {} });
  if (!source) return "";
  const lines = source
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith(">"))
    .join(" ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return lines.length > max ? `${lines.slice(0, max - 1).trimEnd()}…` : lines;
}
