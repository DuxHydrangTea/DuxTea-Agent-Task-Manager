import DOMPurify from "dompurify";
import hljs from "highlight.js";
import { marked } from "marked";
import { createSignal } from "solid-js";

export type DiagramPreview = { html: string; source?: string };
const [activeDiagram, setActiveDiagram] = createSignal<DiagramPreview | null>(null);
export { activeDiagram };

export function closeDiagramModal() {
  setActiveDiagram(null);
}

let mermaidSeq = 0;
let mermaidQueue = Promise.resolve();

export function renderMermaid(source: string, theme: "light" | "dark"): Promise<string> {
  const rendering = mermaidQueue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    const probe = document.createElement("span");
    probe.hidden = true;
    probe.style.colorScheme = theme;
    document.body.append(probe);
    const color = (name: string) => {
      probe.style.color = "var(" + name + ")";
      return getComputedStyle(probe).color;
    };
    try {
      mermaid.initialize({
        startOnLoad: false,
        theme: "base",
        securityLevel: "strict",
        themeVariables: {
          darkMode: theme === "dark",
          background: color("--col"),
          primaryColor: color("--card"),
          primaryTextColor: color("--text"),
          primaryBorderColor: color("--border"),
          lineColor: color("--muted"),
        },
      });
    } finally {
      probe.remove();
    }
    return (await mermaid.render("ak-mmd-" + ++mermaidSeq, source)).svg;
  });
  // Mermaid configuration is shared across renders.
  mermaidQueue = rendering.then(() => {}, () => {});
  return rendering;
}

/**
 * Renders GFM Markdown into sanitized HTML using bundled marked + DOMPurify
 * (completely offline, zero CDN requests).
 */
export function renderMarkdownHtml(source: string): string {
  if (!source) return "";
  const raw = marked.parse(source, { gfm: true, breaks: true }) as string;
  return DOMPurify.sanitize(raw, {
    ADD_TAGS: [
      "svg",
      "path",
      "rect",
      "circle",
      "ellipse",
      "line",
      "polyline",
      "polygon",
      "g",
      "text",
      "tspan",
      "defs",
      "marker",
      "title",
      "figure",
      "figcaption",
    ],
    ADD_ATTR: [
      "viewBox",
      "fill",
      "fill-opacity",
      "stroke",
      "stroke-opacity",
      "stroke-width",
      "stroke-dasharray",
      "stroke-linecap",
      "stroke-linejoin",
      "d",
      "x",
      "y",
      "dx",
      "dy",
      "width",
      "height",
      "rx",
      "ry",
      "cx",
      "cy",
      "r",
      "x1",
      "y1",
      "x2",
      "y2",
      "points",
      "transform",
      "marker-end",
      "markerWidth",
      "markerHeight",
      "refX",
      "refY",
      "orient",
      "text-anchor",
      "dominant-baseline",
      "font-size",
      "class",
    ],
  });
}

function attachExpandButton(box: HTMLElement, source?: string) {
  if (box.querySelector(".dg-expand")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dg-expand";
  btn.title = "Phóng to sơ đồ";
  btn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  const open = () => {
    const clone = box.cloneNode(true) as HTMLElement;
    clone.querySelector(".dg-expand")?.remove();
    setActiveDiagram({ html: clone.innerHTML, source });
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    open();
  });
  box.querySelector("svg, img")?.addEventListener("click", (e) => {
    e.stopPropagation();
    open();
  });
  box.appendChild(btn);
}

/**
 * Hydrates a rendered Markdown container: renders Mermaid diagrams (lazy-loaded),
 * wraps standalone SVGs for zoom, and highlights remaining code blocks.
 */
export function hydrateMarkdown(root: HTMLElement, theme: "light" | "dark"): void {
  // 1. Convert mermaid code blocks into .mermaid divs
  const mermaidBlocks = [...root.querySelectorAll("pre > code.language-mermaid")];
  for (const codeEl of mermaidBlocks) {
    const pre = codeEl.parentElement;
    if (!pre) continue;
    const source = codeEl.textContent ?? "";
    const box = document.createElement("div");
    box.className = "mermaid";
    pre.replaceWith(box);
    void renderMermaid(source, theme).then(
      (svg) => {
        if (!box.isConnected) return;
        box.innerHTML = svg;
        attachExpandButton(box, source);
      },
      (error: Error) => {
        if (!box.isConnected) return;
        box.classList.add("mermaid-err");
        box.textContent = "Lỗi sơ đồ Mermaid: " + error.message + "\n\n" + source;
      },
    );
  }
  // 2. Wrap standalone inline SVGs
  for (const svg of [...root.querySelectorAll(":scope > svg, :scope > p > svg")]) {
    if (svg.closest(".mermaid, .svgview")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "svgview";
    svg.replaceWith(wrapper);
    wrapper.appendChild(svg);
    attachExpandButton(wrapper);
  }

  // 3. Highlight remaining code blocks with bundled highlight.js
  for (const codeEl of [...root.querySelectorAll("pre > code")]) {
    if (codeEl.classList.contains("language-mermaid")) continue;
    hljs.highlightElement(codeEl as HTMLElement);
  }
}
