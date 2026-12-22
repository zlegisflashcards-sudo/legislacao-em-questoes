import sanitizeHtml from "sanitize-html";

const TAGS_PERMITIDAS = [
  "p", "br", "strong", "em", "ul", "ol", "li", "h2", "h3",
  "blockquote", "hr", "table", "thead", "tbody", "tr", "th", "td",
  "div", "a", "img",
];

function safeImageSource(value: string): boolean {
  try {
    const base = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === base.origin
      && /^\/storage\/v1\/object\/public\/records-images\/legisbot\/[a-f0-9-]+\.(png|jpg|webp)$/i.test(url.pathname)
      && !url.search && !url.hash;
  } catch { return false; }
}

export function sanitizarComentarioHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: TAGS_PERMITIDAS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      div: ["class"],
      th: ["scope", "colspan", "rowspan"],
      td: ["colspan", "rowspan"],
      img: ["src", "alt"],
    },
    allowedClasses: {
      div: ["legisbot-highlight"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { a: ["http", "https", "mailto"] },
    allowProtocolRelative: false,
    transformTags: {
      img: (_tagName, attribs) => ({
        tagName: safeImageSource(attribs.src ?? "") ? "img" : "span",
        attribs: safeImageSource(attribs.src ?? "") ? { src: attribs.src, alt: attribs.alt ?? "" } : {} as Record<string, string>,
      }),
      b: "strong",
      i: "em",
      h4: "h3",
      a: (_tagName, attribs) => ({
        tagName: "a",
        attribs: {
          ...attribs,
          target: "_blank",
          rel: "noopener noreferrer",
        },
      }),
    },
    disallowedTagsMode: "discard",
    nonTextTags: [
      "script", "style", "textarea", "option", "noscript", "iframe", "object",
      "embed", "form", "input", "button",
    ],
    enforceHtmlBoundary: true,
  }).trim();
}
