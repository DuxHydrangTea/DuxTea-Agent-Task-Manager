import { For, Show, batch, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { motionEnabled, prefersReducedMotion } from "../state/motion";
import { demoSteps, PresentationDemo, presentationDemoSnapshot } from "./PresentationDemo";
import "../styles/presentation.css";

const slides = [
  {
    effect: "welcome",
    label: "Quy trình làm việc với AI Agent",
    title: "Xin chào!",
    summary: "Hôm nay mình sẽ giới thiệu cách nhóm giao việc, theo dõi và duyệt kết quả của AI Agent với DuxTea.",
    points: [],
  },
  {
    effect: "print",
    label: "Bài toán",
    title: "Giao việc cho AI, rồi theo dõi ở đâu?",
    summary: "DuxTea · Quy trình làm việc với AI Agent",
    points: [
      ["Yêu cầu nằm trong hội thoại", "Agent cần biết việc cần làm và tiêu chí hoàn thành."],
      ["Tiến độ phải hỏi lại", "Người giao việc cần thấy agent đang ở bước nào và đang vướng gì."],
      ["Kết quả cần bằng chứng", "Người duyệt cần xem thay đổi, commit và kết quả kiểm thử."],
    ],
  },
  {
    effect: "drag",
    label: "Giải pháp",
    title: "Một task, bốn bước",
    summary: "Con người và agent phối hợp trên cùng một bảng.",
    points: [
      ["Giao việc", "Người giao việc tạo task, mô tả đầu ra và thêm checklist."],
      ["Agent thực hiện", "Agent nhận task, cập nhật tiến độ và đính kèm kết quả."],
      ["Chờ duyệt", "Người phụ trách kiểm tra thay đổi và phản hồi ngay trên task."],
      ["Hoàn tất", "Khi duyệt xong, thay đổi có nhánh đi qua bước Chờ merge."],
    ],
  },
  {
    effect: "lift",
    label: "Demo",
    title: "Theo chân task AK-43",
    summary: "Từ lỗi màu popup đến bản sửa được duyệt.",
    points: demoSteps.map(({ status, detail }) => [status, detail] as const),
  },
  {
    effect: "iris",
    label: "Kết nối",
    title: "Agent làm việc với DuxTea thế nào?",
    summary: "Agent dùng các thao tác của hệ thống quản lý công việc.",
    points: [
      ["MCP kết nối agent với bảng", "Agent có thể đọc, nhận và cập nhật task qua các công cụ được cung cấp."],
      ["Code Mode gom các thao tác", "Agent có thể dùng JavaScript để lọc dữ liệu và soạn một gói thay đổi."],
      ["Người phụ trách duyệt đề xuất", "Có thể xem trước gói thay đổi trước khi áp dụng vào bảng."],
    ],
  },
  {
    effect: "fold",
    label: "Giá trị",
    title: "Cả nhóm cùng nhìn vào một task",
    summary: "Từ yêu cầu ban đầu đến kết quả được duyệt.",
    points: [
      ["Người giao việc biết tiến độ", "Trạng thái, checklist và lịch sử hoạt động nằm trên cùng một bảng."],
      ["Agent có đầu bài rõ ràng", "Task ghi lại tiêu chí hoàn thành và bối cảnh để tiếp tục khi bàn giao."],
      ["Người duyệt có căn cứ", "Thay đổi, kết quả kiểm thử và commit đi cùng task."],
    ],
  },
  {
    effect: "recap",
    label: "Kết luận",
    title: "Tóm lại",
    summary: "Một quy trình để cả nhóm cùng theo dõi công việc của AI Agent.",
    points: [
      ["Giao việc rõ ràng", "Mỗi task ghi yêu cầu, đầu ra và checklist."],
      ["Theo dõi agent thực hiện", "Xem tiến độ và kết quả kiểm thử ngay trên task."],
      ["Duyệt trước khi hoàn tất", "Người phụ trách xem thay đổi và quyết định có chấp nhận kết quả hay không."],
    ],
  },
  {
    effect: "thanks",
    label: "Hỏi đáp",
    title: "Cảm ơn mọi người!",
    summary: "Mình sẵn sàng trao đổi và trả lời câu hỏi.",
    points: [],
  },
] as const;

type Slide = (typeof slides)[number];
type SlideTransition = { slide: Slide; visible: number; scrollTop: number; direction: "forward" | "backward" };
type DemoSnapshot = ReturnType<typeof presentationDemoSnapshot>;

function TypedTitle(props: { text: string }) {
  let order = 0;
  const words = props.text.split(" ").map((word) =>
    Array.from(word, (letter) => ({ letter, order: order++ })));
  return (
    <span aria-hidden="true">
      <For each={words}>{(word, index) => (
        <>
          {index() > 0 ? " " : ""}
          <span class="presentation-typed-word">
            <For each={word}>{({ letter, order }) => <span style={{ "--letter": order }}>{letter}</span>}</For>
          </span>
        </>
      )}</For>
    </span>
  );
}

function SlideContent(props: { slide: Slide; visible: number; demo: DemoSnapshot; outgoing?: boolean }) {
  return (
    <>
      <div class="presentation-intro">
        <p class="presentation-label">{props.slide.label}</p>
        <h1 id={props.outgoing ? undefined : "presentation-heading"} aria-label={props.slide.title}>
          <Show when={props.slide.effect === "print" && !props.outgoing} fallback={props.slide.title}>
            <TypedTitle text={props.slide.title} />
          </Show>
        </h1>
        <p class="presentation-summary">{props.slide.summary}</p>
        <Show when={props.slide.effect === "drag" && !props.outgoing}>
          <svg class="presentation-cursor" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
            <path d="M4 2l15 12-7 1-3 6L4 2Z" fill="currentColor" stroke="var(--bg)" stroke-width="1.5" stroke-linejoin="round" />
          </svg>
        </Show>
      </div>
      <Show when={props.slide.points.length > 0}>
        <ol class="presentation-points" aria-live={props.outgoing ? undefined : "polite"} aria-relevant="additions">
          <For each={props.slide.points}>
            {([title, description], step) => (
              <Show when={props.visible > step()}>
                <li hidden={props.slide.effect === "lift" && props.visible !== step() + 1}>
                  <h2>{title}</h2>
                  <p>{description}</p>
                </li>
              </Show>
            )}
          </For>
        </ol>
      </Show>
      <Show when={props.slide.effect === "lift" && props.visible > 0}>
        <PresentationDemo snapshot={props.demo} step={props.visible - 1} />
      </Show>
    </>
  );
}

export function Presentation(props: { onClose: () => void }) {
  const [index, setIndex] = createSignal(0);
  const [visible, setVisible] = createSignal(0);
  const [fullscreen, setFullscreen] = createSignal(false);
  const [fullscreenError, setFullscreenError] = createSignal(false);
  const [transition, setTransition] = createSignal<SlideTransition>();
  const demo = presentationDemoSnapshot();
  const slide = () => slides[index()];
  const allShown = () => visible() === slide().points.length;
  const atEnd = () => index() === slides.length - 1 && allShown();
  let root!: HTMLElement;
  let activeSlide!: HTMLElement;

  function changeSlide(target: number, revealed: number) {
    const outgoing: SlideTransition | undefined = motionEnabled() && !prefersReducedMotion() ? {
      slide: slide(),
      visible: visible(),
      scrollTop: activeSlide.scrollTop,
      direction: target > index() ? "forward" : "backward",
    } : undefined;
    batch(() => {
      setTransition(outgoing);
      setIndex(target);
      setVisible(revealed);
    });
  }

  function next() {
    if (!allShown()) setVisible(visible() + 1);
    else if (!atEnd()) changeSlide(index() + 1, 0);
  }

  function previous() {
    if (visible() > 0) setVisible(visible() - 1);
    else if (index() > 0) changeSlide(index() - 1, slides[index() - 1].points.length);
  }

  function onKey(event: KeyboardEvent) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      if (!document.fullscreenElement) props.onClose();
      return;
    }
    const target = event.target;
    const isControl = target instanceof Element && target.closest("button, a, input, select, textarea, [contenteditable]");
    if ((event.key === " " || event.key === "Enter") && isControl) return;
    if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) next();
    } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(event.key)) {
      event.preventDefault();
      if (!event.repeat) previous();
    }
  }

  async function toggleFullscreen() {
    setFullscreenError(false);
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      setFullscreenError(true);
    }
  }

  onMount(() => {
    root.focus();
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === root);
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = (event: MediaQueryListEvent) => { if (event.matches) setTransition(undefined); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", syncFullscreen);
    motionPreference.addEventListener("change", syncMotion);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", syncFullscreen);
      motionPreference.removeEventListener("change", syncMotion);
      if (document.fullscreenElement === root) void document.exitFullscreen().catch(() => {});
    });
  });
  createEffect(() => { if (!motionEnabled()) setTransition(undefined); });

  return (
    <section ref={root} class="presentation" classList={{ "presentation-motion": motionEnabled() }} tabIndex={-1} aria-label="Trình chiếu">
      <header class="presentation-bar">
        <span>DuxTea <span class="presentation-bar-topic">/ Quy trình AI Agent</span></span>
        <div class="presentation-actions">
          <Show when={document.fullscreenEnabled}>
            <button type="button" class="btn" onClick={() => void toggleFullscreen()}>
              {fullscreen() ? "Thu nhỏ" : "Toàn màn hình"}
            </button>
          </Show>
          <button type="button" class="btn" onClick={props.onClose}>Về bảng</button>
        </div>
      </header>
      <Show when={fullscreenError()}><p class="presentation-error" role="status">Trình duyệt chưa thể mở toàn màn hình.</p></Show>
      <div class="presentation-stage" data-transition={transition()?.direction}
        data-effect={transition() ? slide().effect : undefined}
        onClick={(event) => { if (transition() && event.target === event.currentTarget) next(); }}>
        <Show when={transition()} keyed>
          {(outgoing) => (
            <>
              <div class="presentation-slide presentation-outgoing" data-slide={outgoing.slide.effect} aria-hidden="true" inert
                ref={(element) => queueMicrotask(() => { element.scrollTop = outgoing.scrollTop; })}>
                <SlideContent slide={outgoing.slide} visible={outgoing.visible} demo={demo} outgoing />
              </div>
              <div class="presentation-sweep" aria-hidden="true" />
            </>
          )}
        </Show>
        <Show when={slide()} keyed>
          {(current) => (
            <article ref={activeSlide} class="presentation-slide presentation-active" data-slide={current.effect}
              aria-labelledby="presentation-heading"
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget) setTransition(undefined);
              }}>
              <SlideContent slide={current} visible={visible()} demo={demo} />
              <Show when={!atEnd()}>
                <button type="button" class="presentation-click" tabIndex={-1} onClick={next}
                  aria-label={allShown() ? "Chuyển đến slide tiếp theo" : "Hiện thêm một ý"} />
              </Show>
            </article>
          )}
        </Show>
      </div>
      <footer class="presentation-footer">
        <div class="presentation-progress" aria-live="polite">
          <b>Slide {index() + 1}/{slides.length}</b>
          <Show when={slide().points.length > 0}><span>{visible()}/{slide().points.length} ý</span></Show>
        </div>
        <div class="presentation-actions">
          <button type="button" class="btn" onClick={previous} disabled={index() === 0 && visible() === 0}
            aria-label="Quay lại một bước">Lùi</button>
          <button type="button" class="btn presentation-next" onClick={() => atEnd() ? props.onClose() : next()}>
            {atEnd() ? "Kết thúc" : allShown() ? "Slide tiếp" : "Hiện ý tiếp"}
          </button>
        </div>
      </footer>
    </section>
  );
}
