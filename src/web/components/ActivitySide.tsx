import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { boardState, memberByName, openTask, projId } from "../state/board";
import { animateFeedItem, isActorLive } from "../state/motion";
import { sideOpen } from "../state/sse";
import { Avatar } from "./Icon";

export function ActivitySide() {
  const [tab, setTab] = createSignal<"activity" | "mcp">("activity");
  const [now, setNow] = createSignal(Date.now());
  const seenEvIds = new Set<number>();
  let mounted = false;

  onMount(() => {
    for (const ev of boardState.events) seenEvIds.add(ev.id);
    mounted = true;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    onCleanup(() => clearInterval(timer));
  });

  function ago(t: number): string {
    const s = Math.max(0, (now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
    return `${Math.floor(s / 86_400)}d ago`;
  }

  const agents = createMemo(() => boardState.members.filter((m) => m.agent));
  const isLive = (name: string) => isActorLive(name, boardState.seen, now());

  const mcpUrl = () =>
    `${location.origin}/mcp?agent=<name>&project=${encodeURIComponent(projId() || "my-app")}`;

  return (
    <Show when={sideOpen()}>
      <aside class="side" aria-label="Activity and MCP">
        <div class="tabs">
          <button
            type="button"
            class={tab() === "activity" ? "on" : ""}
            onClick={() => setTab("activity")}
          >
            Activity
          </button>
          <button
            type="button"
            class={tab() === "mcp" ? "on" : ""}
            onClick={() => setTab("mcp")}
          >
            MCP
          </button>
        </div>

        <div class="pane">
          <Show
            when={tab() === "activity"}
            fallback={
              <div class="mcp">
                <h4>Endpoint</h4>
                <div class="tool">{mcpUrl()}</div>

                <h4 style={{ "margin-top": "18px" }}>Agents</h4>
                <Show
                  when={agents().length > 0}
                  fallback={<p style={{ color: "var(--muted)" }}>No agents yet.</p>}
                >
                  <For each={agents()}>
                    {(m) => (
                      <div class="agent">
                        <span
                          class={`av-wrap ${isLive(m.name) ? "live" : ""}`}
                          style={{ "--ac": m.color || "var(--accent)" }}
                        >
                          <Avatar name={m.name} member={m} />
                        </span>
                        <div>
                          <div style={{ "font-weight": "600" }}>{m.name}</div>
                          <small style={{ color: "var(--muted)" }}>
                            {isLive(m.name)
                              ? `active ${ago(boardState.seen[m.name])}`
                              : boardState.seen[m.name]
                                ? `last seen ${ago(boardState.seen[m.name])}`
                                : "not seen yet"}
                          </small>
                        </div>
                        <Show when={isLive(m.name)}>
                          <span class="st" title="Connected within 5 minutes" />
                        </Show>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            }
          >
            <ul class="feed">
              <Show
                when={boardState.events.length > 0}
                fallback={
                  <li style={{ color: "var(--muted)", "justify-content": "center" }}>
                    No activity yet
                  </li>
                }
              >
                <For each={boardState.events}>
                  {(ev) => {
                    const hasTask = () =>
                      Boolean(ev.taskId && boardState.tasks.some((t) => t.id === ev.taskId));
                    return (
                      <li
                        ref={(el) => {
                          if (!seenEvIds.has(ev.id)) {
                            seenEvIds.add(ev.id);
                            if (mounted) animateFeedItem(el);
                          }
                        }}
                        class={hasTask() ? "link" : ""}
                        onClick={() => hasTask() && ev.taskId && openTask(ev.taskId)}
                      >
                        <Avatar name={ev.who} member={memberByName(ev.who)} />
                        <div style={{ flex: 1, "min-width": 0 }}>
                          <div>
                            <b>{ev.who}</b> {ev.action}{" "}
                            <Show when={ev.taskId}>
                              <code>{ev.taskId}</code>{" "}
                            </Show>
                            <Show when={ev.detail}>
                              <span>{ev.detail}</span>
                            </Show>
                          </div>
                          <small>
                            {ago(ev.t)} · via {ev.via}
                          </small>
                        </div>
                      </li>
                    );
                  }}
                </For>
              </Show>
            </ul>
          </Show>
        </div>
      </aside>
    </Show>
  );
}
