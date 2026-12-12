import { Marked } from "/Vendor/marked.js";
import { Icon } from "./Icons.js";

let hljs = null;
const hljsReady = import("/Vendor/highlight.js").then(module => {
  hljs = module.default;
  return hljs;
}).catch(() => null);

export function Escape(text) {
  return String(text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function SafeUrl(href) {
  if (!href) return null;
  try {
    const url = new URL(href, location.href);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

const marked = new Marked({ gfm: true, breaks: false });

marked.use({
  renderer: {
    html({ text }) {
      return Escape(text);
    },
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      const url = SafeUrl(href);
      if (!url) return inner;
      return `<a href="${Escape(url)}"${title ? ` title="${Escape(title)}"` : ""} target="_blank" rel="noopener noreferrer">${inner}</a>`;
    },
    image({ href, text }) {
      const url = SafeUrl(href);
      return url ? `<a href="${Escape(url)}" target="_blank" rel="noopener noreferrer">${Escape(text || url)}</a>` : Escape(text || "");
    },
    code({ text, lang }) {
      const language = ((lang || "").match(/^[\w+#.-]+/) || [""])[0].toLowerCase();
      return `<div class="code-block"><div class="code-head"><span>${Escape(language || "text")}</span><button class="code-copy" type="button">${Icon("copy", 14)}<span>Copy</span></button></div><pre><code${language ? ` data-lang="${Escape(language)}"` : ""}>${Escape(text.replace(/\n$/, ""))}</code></pre></div>`;
    }
  }
});

export function RenderMarkdown(text) {
  return marked.parse(text || "", { async: false });
}

export async function Highlight(root) {
  const blocks = root.querySelectorAll("pre code:not([data-highlighted])");
  if (!blocks.length) return;
  const engine = hljs || (await hljsReady);
  if (!engine) return;
  for (const block of blocks) {
    const lang = block.dataset.lang;
    const source = block.textContent;
    try {
      const result = lang && engine.getLanguage(lang)
        ? engine.highlight(source, { language: lang, ignoreIllegals: true })
        : source.length < 20000 ? engine.highlightAuto(source) : null;
      if (result) block.innerHTML = result.value;
    } catch {}
    block.dataset.highlighted = "1";
  }
}
