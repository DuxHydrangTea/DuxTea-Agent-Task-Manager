import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { Anchor, Comment, Task } from "../../shared/types";
import { boardState, openTask, projId, saveAndReload, selectedPlanId, setSelectedPlanId } from "../state/board";
import { CommentBubble } from "./CommentBubble";
import { MarkdownView } from "./MarkdownView";
import { planStatusLabel } from "../lib/vi";

const PLAN_COLOR: Record<string, string> = {
  draft: "var(--muted)",
  awaiting: "var(--p-high)",
  approved: "var(--ok)",
  implemented: "var(--ok)",
  "implemented-deviations": "var(--plan-dev)",
  superseded: "var(--muted)",
};

export function PlansViewer() {
  const plans = createMemo(() =>
    boardState.tasks
      .filter((t) => Boolean(t.plan || t.planStatus))
      .sort((a, b) => (b.planUpdated || b.updated) - (a.planUpdated || a.updated))
  );

  const current = createMemo<Task | undefined>(() => {
    const list = plans();
    const id = selectedPlanId();
    return list.find((t) => t.id === id) ?? list[0];
  });

  const [editing, setEditing] = createSignal(false);
  const [draftBody, setDraftBody] = createSignal("");
  const [pendingAnchor, setPendingAnchor] = createSignal<Anchor | null>(null);
  const [passageNote, setPassageNote] = createSignal("");

  let bodyEl: HTMLDivElement | undefined;

  createEffect(() => {
    const t = current();
    if (t) {
      setDraftBody(t.plan ?? "");
      setEditing(false);
      setPendingAnchor(null);
      setPassageNote("");
    }
  });

  function captureSelection() {
    const t = current();
    if (!t || t.planFormat === "html" || !bodyEl) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim().replace(/\s+/g, " ");
    if (!text || text.length > 500) return;
    if (!bodyEl.contains(sel.anchorNode) || !bodyEl.contains(sel.focusNode)) return;

    const full = bodyEl.innerText;
    const idx = full.indexOf(sel.toString().trim());
    const prefix = idx > 0 ? full.slice(Math.max(0, idx - 64), idx) : "";
    const suffix =
      idx >= 0 ? full.slice(idx + sel.toString().trim().length, idx + sel.toString().trim().length + 64) : "";

    let section = "";
    let el: Node | null = sel.anchorNode;
    while (el && el !== bodyEl) {
      if (el instanceof HTMLElement && /^H[1-4]$/.test(el.tagName)) {
        section = el.textContent?.trim() ?? "";
        break;
      }
      el = el.previousSibling ?? el.parentElement;
    }

    setPendingAnchor({ quote: text, prefix, suffix, section });
  }

  async function savePlanEdit() {
    const t = current();
    if (!t) return;
    await saveAndReload("set_plan", {
      id: t.id,
      body: draftBody(),
      version: t.planVersion ?? 0,
    });
    setEditing(false);
  }

  async function approvePlan() {
    const t = current();
    if (!t) return;
    await saveAndReload("set_plan", {
      id: t.id,
      status: "approved",
      version: t.planVersion ?? 0,
    });
  }

  async function submitPassageComment() {
    const t = current();
    const anchor = pendingAnchor();
    const text = passageNote().trim();
    if (!t || !anchor || !text) return;
    setPassageNote("");
    setPendingAnchor(null);
    await saveAndReload("add_comment", { id: t.id, text, anchor });
  }

  const threads = createMemo(() => {
    const t = current();
    if (!t) return [];
    const byParent = new Map<number, Comment[]>();
    const roots: Comment[] = [];
    for (const c of t.comments) {
      if (c.replyTo) {
        const arr = byParent.get(c.replyTo) ?? [];
        arr.push(c);
        byParent.set(c.replyTo, arr);
      } else if (c.quote) {
        roots.push(c);
      }
    }
    return roots.map((root) => ({ root, replies: byParent.get(root.id) ?? [] }));
  });

  return (
    <div class="plans-wrap">
      <aside class="plans-list">
        <h3>Kế hoạch ({plans().length})</h3>
        <div class="plist">
          <Show when={plans().length > 0} fallback={<div class="pempty">Chưa có kế hoạch nào</div>}>
            <For each={plans()}>
              {(t) => (
                <div
                  class={`pitem ${current()?.id === t.id ? "on" : ""}`}
                  onClick={() => setSelectedPlanId(t.id)}
                >
                  <div class="pn">
                    <b>
                      {t.id} · {t.title}
                    </b>
                    <small>
                      <span
                        class="plan-badge"
                        style={{ "--plc": PLAN_COLOR[t.planStatus ?? ""] ?? "var(--muted)" }}
                      >
                        v{t.planVersion ?? 1} · {planStatusLabel(t.planStatus ?? "")}
                      </span>
                    </small>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>
      </aside>

      <section class="plans-main">
        <Show
          when={current()}
          fallback={
            <div class="pempty">
              Chọn một kế hoạch, hoặc yêu cầu AI agent đính kèm kế hoạch bằng công cụ <code>set_plan</code>.
            </div>
          }
        >
          {(t) => (
            <>
              <div class="plans-head">
                <div>
                  <span style={{ font: "12px var(--mono)", color: "var(--muted)" }}>{t().id}</span>{" "}
                  <span
                    class="plan-badge"
                    style={{ "--plc": PLAN_COLOR[t().planStatus ?? ""] ?? "var(--muted)" }}
                  >
                    v{t().planVersion ?? 1} · {planStatusLabel(t().planStatus ?? "")}
                  </span>
                  <Show when={t().planPath}>
                    {(p) => (
                      <small style={{ "margin-left": "8px", color: "var(--muted)", font: "12px var(--mono)" }}>
                        {p()}
                      </small>
                    )}
                  </Show>
                </div>

                <div class="spacer" />

                <button type="button" class="ctl" onClick={() => openTask(t().id)}>
                  Mở công việc
                </button>

                <Show when={t().planFormat !== "html"}>
                  <button
                    type="button"
                    class="ctl"
                    onClick={() => setEditing((v) => !v)}
                  >
                    {editing() ? "Hủy sửa" : "Chỉnh sửa"}
                  </button>
                </Show>

                <Show when={t().planFormat === "html"}>
                  <a
                    class="ctl"
                    style={{ "text-decoration": "none" }}
                    href={`/api/p/${encodeURIComponent(projId())}/plan/${encodeURIComponent(t().id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Mở tab mới ↗
                  </a>
                </Show>

                <Show when={t().planStatus !== "approved"}>
                  <button type="button" class="btn" onClick={() => void approvePlan()}>
                    Duyệt kế hoạch
                  </button>
                </Show>
              </div>

              <div class="plans-body">
                <div class="plans-doc">
                  <Show
                    when={!editing()}
                    fallback={
                      <div>
                        <textarea
                          class="d-desc"
                          style={{ "min-height": "420px" }}
                          value={draftBody()}
                          onInput={(e) => setDraftBody(e.currentTarget.value)}
                        />
                        <div style={{ display: "flex", gap: "8px", "margin-top": "10px" }}>
                          <button type="button" class="btn" onClick={() => void savePlanEdit()}>
                            Lưu phiên bản mới
                          </button>
                          <button type="button" class="ctl" onClick={() => setEditing(false)}>
                            Hủy
                          </button>
                        </div>
                      </div>
                    }
                  >
                    <Show
                      when={t().planFormat === "html"}
                      fallback={
                        <div ref={bodyEl} onMouseUp={captureSelection}>
                          <p style={{ color: "var(--muted)", "font-size": "12px", "margin-top": "0" }}>
                            Mẹo: bôi đen một đoạn văn bản trong kế hoạch để gắn bình luận góp ý theo ngữ cảnh.
                          </p>
                          <MarkdownView class="pv" text={t().plan ?? ""} />
                        </div>
                      }
                    >
                      <iframe
                        class="plan-frame"
                        title={`Kế hoạch ${t().id}`}
                        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals"
                        src={`/api/p/${encodeURIComponent(projId())}/plan/${encodeURIComponent(t().id)}?v=${t().planVersion ?? 0}`}
                      />
                    </Show>
                  </Show>
                </div>

                <aside class="plans-comments">
                  <h4>Bình luận theo đoạn ({threads().length})</h4>

                  <Show when={pendingAnchor()}>
                    {(a) => (
                      <div class="bubble" style={{ "margin-bottom": "14px", border: "1px solid var(--accent)" }}>
                        <small style={{ color: "var(--muted)" }}>Đoạn trích đã chọn:</small>
                        <blockquote style={{ margin: "4px 0 8px", "font-size": "12.5px" }}>
                          “{a().quote}”
                        </blockquote>
                        <textarea
                          class="inp"
                          rows={3}
                          placeholder="Nội dung góp ý..."
                          value={passageNote()}
                          onInput={(e) => setPassageNote(e.currentTarget.value)}
                        />
                        <div style={{ display: "flex", gap: "6px", "margin-top": "6px" }}>
                          <button type="button" class="btn" onClick={() => void submitPassageComment()}>
                            Đăng
                          </button>
                          <button type="button" class="ctl" onClick={() => setPendingAnchor(null)}>
                            Hủy
                          </button>
                        </div>
                      </div>
                    )}
                  </Show>

                  <For each={threads()}>
                    {(th) => (
                      <CommentBubble taskId={t().id} comment={th.root} replies={th.replies} />
                    )}
                  </For>
                </aside>
              </div>
            </>
          )}
        </Show>
      </section>
    </div>
  );
}
