import type { Member } from "../../shared/types";

const GLYPH: Record<string, string> = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1M15 13v1"/>',
  claude: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/>',
  codex: '<path d="m5 8 4 4-4 4M12 17h7"/>',
  pi: '<path d="M4 7h16M9 7v12M15 7v9a3 3 0 0 0 3 3"/>',
  opencode: '<path d="m8 6-6 6 6 6M16 6l6 6-6 6"/>',
  gemini:
    '<path d="M12 3c.6 4.8 4.2 8.4 9 9-4.8.6-8.4 4.2-9 9-.6-4.8-4.2-8.4-9-9 4.8-.6 8.4-4.2 9-9z"/>',
  cursor: '<path d="m5 3 6 17 2.5-7.5L21 10z"/>',
  copilot:
    '<circle cx="8" cy="13" r="3"/><circle cx="16" cy="13" r="3"/><path d="M11 13h2M4 10l2-4h12l2 4"/>',
};

const AUTO_ICON: Record<string, string> = {
  claude: "claude",
  codex: "codex",
  pi: "pi",
  opencode: "opencode",
  gemini: "gemini",
  cursor: "cursor",
  copilot: "copilot",
};

export function iconOf(name: string, m?: Member): string {
  if (m?.icon && GLYPH[m.icon]) return m.icon;
  if (AUTO_ICON[name]) return AUTO_ICON[name];
  return m?.agent ? "bot" : "user";
}

export function Avatar(props: { name: string; member?: Member }) {
  const key = () => iconOf(props.name, props.member);
  const bg = () => props.member?.color || "#7f848e";

  return (
    <span class="avatar" style={{ background: bg() }} title={props.name}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        innerHTML={GLYPH[key()] ?? GLYPH.user}
      />
    </span>
  );
}
