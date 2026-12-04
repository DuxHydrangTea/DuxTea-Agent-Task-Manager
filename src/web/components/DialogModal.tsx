import { Show, createEffect, createSignal } from "solid-js";
import { animatePanelIn } from "../state/motion";

type DialogKind = "alert" | "confirm" | "prompt";

interface DialogRequest {
  kind: DialogKind;
  title: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  resolve: (value: unknown) => void;
}

const [dialogReq, setDialogReq] = createSignal<DialogRequest | null>(null);
const [inputValue, setInputValue] = createSignal("");

export function dialogOpen(): boolean {
  return dialogReq() !== null;
}

export function closeDialog(): void {
  const req = dialogReq();
  if (!req) return;
  setDialogReq(null);
  if (req.kind === "prompt") req.resolve(null);
  else if (req.kind === "confirm") req.resolve(false);
  else req.resolve(undefined);
}

export function openAlert(options: {
  title: string;
  message?: string;
  confirmText?: string;
}): Promise<void> {
  return new Promise((resolve) => {
    setDialogReq({
      kind: "alert",
      title: options.title,
      message: options.message,
      confirmText: options.confirmText ?? "Đóng",
      resolve: () => resolve(),
    });
  });
}

export function openConfirm(options: {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    setDialogReq({
      kind: "confirm",
      title: options.title,
      message: options.message,
      confirmText: options.confirmText ?? "Xác nhận",
      cancelText: options.cancelText ?? "Hủy",
      danger: options.danger,
      resolve: (v) => resolve(Boolean(v)),
    });
  });
}

export function openPrompt(options: {
  title: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}): Promise<string | null> {
  return new Promise((resolve) => {
    setInputValue(options.defaultValue ?? "");
    setDialogReq({
      kind: "prompt",
      title: options.title,
      message: options.message,
      placeholder: options.placeholder,
      defaultValue: options.defaultValue,
      confirmText: options.confirmText ?? "Xác nhận",
      cancelText: options.cancelText ?? "Hủy",
      danger: options.danger,
      resolve: (v) => resolve(typeof v === "string" ? v : null),
    });
  });
}

export function DialogModal() {
  let panelRef: HTMLDivElement | undefined;
  let inputRef: HTMLInputElement | undefined;
  let confirmBtnRef: HTMLButtonElement | undefined;

  createEffect(() => {
    const req = dialogReq();
    if (!req) return;
    queueMicrotask(() => {
      animatePanelIn(panelRef, "modal");
      if (req.kind === "prompt") {
        inputRef?.focus();
        inputRef?.select();
      } else {
        confirmBtnRef?.focus();
      }
    });
  });

  function submit() {
    const req = dialogReq();
    if (!req) return;
    setDialogReq(null);
    if (req.kind === "prompt") req.resolve(inputValue());
    else if (req.kind === "confirm") req.resolve(true);
    else req.resolve(undefined);
  }

  return (
    <Show when={dialogReq()}>
      {(req) => (
        <div
          class="dialog-backdrop show"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dialogTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDialog();
          }}
        >
          <div ref={panelRef} class="dialog-panel">
            <div class="dialog-head">
              <h3 id="dialogTitle">{req().title}</h3>
              <button type="button" class="icon-btn" onClick={() => closeDialog()} aria-label="Đóng">
                ✕
              </button>
            </div>
            <Show when={req().message}>
              <p class="dialog-msg">{req().message}</p>
            </Show>
            <Show when={req().kind === "prompt"}>
              <input
                ref={inputRef}
                class="inp dialog-inp"
                value={inputValue()}
                placeholder={req().placeholder ?? ""}
                onInput={(e) => setInputValue(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submit();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    closeDialog();
                  }
                }}
              />
            </Show>
            <div class="dialog-actions">
              <Show when={req().kind !== "alert"}>
                <button type="button" class="ctl" onClick={() => closeDialog()}>
                  {req().cancelText ?? "Hủy"}
                </button>
              </Show>
              <button
                ref={confirmBtnRef}
                type="button"
                class={req().danger ? "ctl danger" : "btn"}
                onClick={() => submit()}
              >
                {req().confirmText ?? "Xác nhận"}
              </button>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}
