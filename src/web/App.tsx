import { Show, createResource } from "solid-js";

interface HealthResponse {
  ok: boolean;
  name: string;
  runtime: string;
}

async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch("/api/health");
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as HealthResponse;
}

export default function App() {
  const [health] = createResource(fetchHealth);

  return (
    <main
      style={{
        "min-height": "100vh",
        margin: "0",
        display: "grid",
        "place-items": "center",
        background: "#111317",
        color: "#e6edf3",
        "font-family":
          "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <section
        style={{
          display: "flex",
          "flex-direction": "column",
          "align-items": "center",
          gap: "14px",
          padding: "32px 40px",
          "border-radius": "14px",
          background: "#181b20",
          border: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <img src="/logo.svg" width="56" height="56" alt="agent-kanban logo" />
        <h1 style={{ margin: "0", "font-size": "22px", "font-weight": "600" }}>agent-kanban</h1>
        <p style={{ margin: "0", "font-size": "14px", color: "#9aa4b2" }}>
          <Show
            when={!health.loading}
            fallback={<span>Connecting to Bun backend...</span>}
          >
            <Show
              when={!health.error && health()}
              fallback={<span style={{ color: "#e06c75" }}>Backend offline</span>}
            >
              {(data) => (
                <span style={{ color: "#98c379" }}>
                  Connected ({data().runtime} runtime · status ok)
                </span>
              )}
            </Show>
          </Show>
        </p>
      </section>
    </main>
  );
}
