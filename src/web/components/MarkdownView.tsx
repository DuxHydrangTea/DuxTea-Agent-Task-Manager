import { createEffect } from "solid-js";
import { hydrateMarkdown, renderMarkdownHtml } from "../lib/markdown";

export function MarkdownView(props: { text: string; class?: string }) {
  let containerRef: HTMLDivElement | undefined;

  createEffect(() => {
    const html = renderMarkdownHtml(props.text);
    if (!containerRef) return;
    containerRef.innerHTML = html;
    void hydrateMarkdown(containerRef);
  });

  return <div ref={containerRef} class={`md ${props.class ?? ""}`} />;
}
