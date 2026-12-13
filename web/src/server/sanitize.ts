import "server-only";
import sanitizeHtml from "sanitize-html";

/**
 * Cleans email HTML for display. Scripts, forms, frames and event handlers are removed.
 * Remote images are still blocked separately by the viewer's Content-Security-Policy.
 */
export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      "img", "font", "center", "span", "div", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
      "colgroup", "col", "caption", "u", "s", "small", "big", "sup", "sub", "hr", "br",
    ],
    allowedAttributes: {
      "*": ["style", "align", "valign", "width", "height", "bgcolor", "color", "dir", "lang", "title"],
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
  });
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
