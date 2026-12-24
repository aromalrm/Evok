import "server-only";
import sanitizeHtml from "sanitize-html";

/**
 * Cleans email HTML for display. Scripts, forms, frames and event handlers are removed.
 * The viewer's Content-Security-Policy blocks every remote load. D70: so pictures can show, their
 * addresses (in <img>, background attributes, inline styles and style sheets) are rewritten to
 * Evok's own proxy by `opts.image`, and pictures carried inside the email (cid:) to their
 * attachment by `opts.cid`. Anything not rewritten stays blocked.
 *
 * D69: the email's own style sheet and classes are kept, as Gmail does, so newsletters can lay
 * themselves out for phones and hide their preview line. It is safe in Evok's viewer: the frame
 * runs no scripts, and its policy blocks any remote load a style sheet could make.
 */
export type PictureLinks = {
  /** A remote picture's address in Evok's proxy, or null to leave it blocked. */
  image?: (url: string) => string | null;
  /** A picture carried in the email, by its Content-ID, or null. */
  cid?: (contentId: string) => string | null;
};

/** Where a picture address should point instead, or null to leave it as it is. */
function pictureLink(raw: string, links: PictureLinks): string | null {
  const url = raw.trim();
  if (/^cid:/i.test(url)) return links.cid?.(decodeURIComponent(url.slice(4)).replace(/^<|>$/g, "")) ?? null;
  if (/^https?:\/\//i.test(url)) return links.image?.(url) ?? null;
  return null;
}

/** Rewrites `url(...)` in CSS (inline styles and style sheets). */
function cssPictures(css: string, links: PictureLinks): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (whole, _q: string, url: string) => {
    const to = pictureLink(url, links);
    return to ? `url("${to}")` : whole;
  });
}

function pictureAttribs(attribs: sanitizeHtml.Attributes, links: PictureLinks): sanitizeHtml.Attributes {
  const out = { ...attribs };
  if (out.background) {
    const to = pictureLink(out.background, links);
    if (to) out.background = to;
  }
  if (out.style) out.style = cssPictures(out.style, links);
  return out;
}

export function sanitizeEmailHtml(html: string, links: PictureLinks = {}): string {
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
        attribs: { ...pictureAttribs(attribs, links), target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
      img: (tagName, attribs) => {
        const out = pictureAttribs(attribs, links);
        const to = out.src ? pictureLink(out.src, links) : null;
        if (to) out.src = to;
        return { tagName, attribs: out };
      },
      "*": (tagName, attribs) => ({ tagName, attribs: pictureAttribs(attribs, links) }),
    },
  }), links);
}

/**
 * Tidies the style sheets the sanitiser let through. It escapes `<` and `>` inside them; `>` is
 * put back (CSS uses it, and it can't end a style block: only `</style` can, and `<` stays
 * escaped). And Evok shows every email on white, so an email's own dark-mode rules (white text)
 * must never apply: an unknown value makes that media query false, the way Gmail ignores them.
 */
function fixStyleSheets(html: string, links: PictureLinks): string {
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, open: string, css: string, close: string) =>
    open + cssPictures(css.replace(/&gt;/g, ">").replace(/prefers-color-scheme\s*:\s*dark/gi, "prefers-color-scheme: evok-light"), links) + close,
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
