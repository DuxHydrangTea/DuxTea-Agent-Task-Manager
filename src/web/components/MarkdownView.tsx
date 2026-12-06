import { createEffect, createMemo, untrack } from "solid-js";
import { hydrateMarkdown, renderMarkdownHtml } from "../lib/markdown";
import { resolvedTheme } from "../state/theme";

export function MarkdownView(props: { text: string; class?: string }) {
  let containerRef: HTMLDivElement | undefined;
  const html = createMemo(() => renderMarkdownHtml(props.text));

  createEffect(() => {
    const content = html();
    if (!containerRef) return;
    const theme = content.includes('class="language-mermaid"') ? resolvedTheme() : untrack(resolvedTheme);
    containerRef.innerHTML = content;
    hydrateMarkdown(containerRef, theme);
  });

  return <div ref={containerRef} class={`md ${props.class ?? ""}`} />;
}
