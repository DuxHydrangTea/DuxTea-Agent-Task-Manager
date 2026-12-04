import DOMPurify from "dompurify";
import hljs from "highlight.js";
import { marked } from "marked";
import { createSignal } from "solid-js";

const [diagramHtml, setDiagramHtml] = createSignal<string | null>(null);

export function openDiagramModal(html: string) {
  setDiagramHtml(html);
}

export function closeDiagramModal() {
  setDiagramHtml(null);
}

export { diagramHtml };

let mermaidSeq = 0;

function readCssVar(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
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

function attachExpandButton(box: HTMLElement) {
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
    openDiagramModal(clone.innerHTML);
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
export async function hydrateMarkdown(root: HTMLElement): Promise<void> {
  // 1. Convert mermaid code blocks into .mermaid divs
  const mermaidBlocks = [...root.querySelectorAll("pre > code.language-mermaid")];
  if (mermaidBlocks.length > 0) {
    const mermaidMod = await import("mermaid");
    const mermaid = mermaidMod.default;
    const isDark =
      document.documentElement.dataset.theme === "dark" ||
      (!document.documentElement.dataset.theme &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);

    mermaid.initialize({
      startOnLoad: false,
      theme: "base",
      securityLevel: "strict",
      themeVariables: {
        darkMode: isDark,
        background: readCssVar("--col", isDark ? "#171716" : "#edeae4"),
        primaryColor: readCssVar("--card", isDark ? "#1d1c1b" : "#fefdfa"),
        primaryTextColor: readCssVar("--text", isDark ? "#e1dfda" : "#1c1a18"),
        primaryBorderColor: readCssVar("--border", isDark ? "#2c2a28" : "#e3ded6"),
        lineColor: readCssVar("--muted", isDark ? "#88847f" : "#6e6961"),
      },
    });

    for (const codeEl of mermaidBlocks) {
      const pre = codeEl.parentElement;
      if (!pre) continue;
      const def = codeEl.textContent ?? "";
      const box = document.createElement("div");
      box.className = "mermaid";
      pre.replaceWith(box);
      try {
        const id = `ak-mmd-${++mermaidSeq}`;
        const { svg } = await mermaid.render(id, def);
        box.innerHTML = svg;
        attachExpandButton(box);
      } catch (err) {
        box.classList.add("mermaid-err");
        box.textContent = `Lỗi sơ đồ Mermaid: ${(err as Error).message}\n\n${def}`;
      }
    }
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
