import { For, Show, createEffect, createSignal } from "solid-js";
import type { SearchHit } from "../../shared/types";
import { PRIO_COLOR, openTask, projId, switchProject } from "../state/board";
import { animatePanelIn } from "../state/motion";

const [palOpen, setPalOpen] = createSignal(false);

export function openPalette() {
  setPalOpen(true);
}

export function closePalette() {
  setPalOpen(false);
}

export { palOpen };

const QUICK_FILTERS = ["is:open", "is:done", "is:human", "prio:high", "label:bug"];

export function Palette() {
  const [query, setQuery] = createSignal("");
  const [hits, setHits] = createSignal<SearchHit[]>([]);
  const [selIdx, setSelIdx] = createSignal(0);
  let inputRef: HTMLInputElement | undefined;
  let palRef: HTMLDivElement | undefined;
  let searchSeq = 0;

  async function runSearch(q: string) {
    const seq = ++searchSeq;
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    if (!res.ok) return;
    const list = (await res.json()) as SearchHit[];
    if (seq === searchSeq) {
      setHits(list);
      setSelIdx(0);
    }
  }

  createEffect(() => {
    if (palOpen()) {
      setQuery("");
      void runSearch("");
      queueMicrotask(() => {
        animatePanelIn(palRef, "palette");
        inputRef?.focus();
      });
    }
  });

  async function chooseHit(hit: SearchHit) {
    closePalette();
    if (hit.project !== projId()) {
      await switchProject(hit.project);
    }
    openTask(hit.id);
  }

  function onKeyDown(e: KeyboardEvent) {
    const list = hits();
    if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (list.length > 0) setSelIdx((i) => (i + 1) % list.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (list.length > 0) setSelIdx((i) => (i - 1 + list.length) % list.length);
      return;
    }
    if (e.key === "Enter" && list[selIdx()]) {
      e.preventDefault();
      void chooseHit(list[selIdx()]);
    }
  }

  return (
    <Show when={palOpen()}>
      <div
        class="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Tìm kiếm toàn cục"
        onClick={(e) => {
          if (e.target === e.currentTarget) closePalette();
        }}
      >
        <div class="pal" ref={palRef}>
          <div class="palbar">
            <span>🔎</span>
            <input
              ref={inputRef}
              placeholder="Tìm công việc trên mọi dự án (vd: is:open @claude #bug prio:high)..."
              value={query()}
              onInput={(e) => {
                const val = e.currentTarget.value;
                setQuery(val);
                void runSearch(val);
              }}
              onKeyDown={onKeyDown}
            />
            <span class="kbd">ESC</span>
          </div>

          <div class="presults">
            <Show
              when={hits().length > 0}
              fallback={<div class="pempty">Không tìm thấy công việc phù hợp</div>}
            >
              <For each={hits()}>
                {(hit, idx) => (
                  <div
                    class={`pres ${idx() === selIdx() ? "on" : ""}`}
                    onMouseEnter={() => setSelIdx(idx())}
                    onClick={() => void chooseHit(hit)}
                  >
                    <span class="pid">{hit.id}</span>
                    <span class="pt">{hit.title}</span>
                    <span class="pm">
                      <span>{hit.projectName}</span>
                      <span>·</span>
                      <span>{hit.columnName}</span>
                      <span
                        class="swatch"
                        style={{ background: PRIO_COLOR[hit.priority] ?? "var(--p-med)" }}
                      />
                    </span>
                    <Show when={hit.snippet || hit.where}>
                      <span class="ps">
                        <Show when={hit.where}>
                          <i>{hit.where}: </i>
                        </Show>
                        {hit.snippet}
                      </span>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </div>

          <div class="pfoot">
            <span>Bộ lọc:</span>
            <For each={QUICK_FILTERS}>
              {(chip) => (
                <button
                  type="button"
                  onClick={() => {
                    const next = `${query().trim()} ${chip}`.trim();
                    setQuery(next);
                    void runSearch(next);
                    inputRef?.focus();
                  }}
                >
                  {chip}
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </Show>
  );
}
