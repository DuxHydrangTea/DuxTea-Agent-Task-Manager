import { For, Show, createSignal } from "solid-js";
import type { Comment } from "../../shared/types";
import { memberByName, saveAndReload } from "../state/board";
import { Avatar } from "./Icon";
import { MarkdownView } from "./MarkdownView";

export function CommentBubble(props: {
  taskId: string;
  comment: Comment;
  replies: Comment[];
}) {
  const [replyOpen, setReplyOpen] = createSignal(false);
  const [replyText, setReplyText] = createSignal("");

  async function sendReply() {
    const text = replyText().trim();
    if (!text) return;
    setReplyText("");
    setReplyOpen(false);
    await saveAndReload("add_comment", {
      id: props.taskId,
      text,
      reply_to: props.comment.id,
    });
  }

  return (
    <div class="comment">
      <Avatar name={props.comment.who} member={memberByName(props.comment.who)} />
      <div class="bubble">
        <div class="who">
          <b>{props.comment.who}</b>
          <small>{new Date(props.comment.t).toLocaleString()}</small>
          <Show when={props.comment.resolved}>
            <span class="tag" style={{ "--lc": "var(--ok)", "margin-left": "6px" }}>
              Đã xử lý
            </span>
          </Show>
          <div class="spacer" />
          <button
            type="button"
            class="icon-btn"
            title={props.comment.resolved ? "Mở lại" : "Đánh dấu đã xử lý"}
            onClick={() =>
              void saveAndReload("resolve_comment", {
                task: props.taskId,
                id: props.comment.id,
                resolved: !props.comment.resolved,
              })
            }
          >
            {props.comment.resolved ? "Mở lại" : "Đã xong"}
          </button>
          <button
            type="button"
            class="icon-btn"
            onClick={() => setReplyOpen((v) => !v)}
          >
            Trả lời
          </button>
          <button
            type="button"
            class="icon-btn danger"
            title="Xóa bình luận"
            onClick={() =>
              void saveAndReload("delete_comment", {
                task: props.taskId,
                id: props.comment.id,
              })
            }
          >
            ✕
          </button>
        </div>

        <Show when={props.comment.quote}>
          {(quote) => (
            <blockquote
              style={{
                margin: "4px 0 8px",
                padding: "4px 10px",
                "border-left": "3px solid var(--accent)",
                color: "var(--muted)",
                "font-size": "12.5px",
              }}
            >
              “{quote()}”
              <Show when={props.comment.section}>
                <span> · {props.comment.section}</span>
              </Show>
            </blockquote>
          )}
        </Show>

        <MarkdownView text={props.comment.text} />

        <Show when={props.replies.length > 0}>
          <div style={{ "margin-top": "10px", "padding-left": "12px", "border-left": "2px solid var(--border)" }}>
            <For each={props.replies}>
              {(rep) => (
                <div style={{ display: "flex", gap: "8px", "margin-top": "8px" }}>
                  <Avatar name={rep.who} member={memberByName(rep.who)} />
                  <div style={{ flex: 1, "min-width": 0 }}>
                    <div class="who">
                      <b>{rep.who}</b>
                      <small>{new Date(rep.t).toLocaleString()}</small>
                      <div class="spacer" />
                      <button
                        type="button"
                        class="icon-btn danger"
                        onClick={() =>
                          void saveAndReload("delete_comment", {
                            task: props.taskId,
                            id: rep.id,
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>
                    <MarkdownView text={rep.text} />
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={replyOpen()}>
          <div class="compose" style={{ "margin-top": "8px" }}>
            <textarea
              placeholder="Viết phản hồi..."
              value={replyText()}
              onInput={(e) => setReplyText(e.currentTarget.value)}
            />
            <div class="row">
              <span />
              <div style={{ display: "flex", gap: "6px" }}>
                <button type="button" class="ctl" onClick={() => setReplyOpen(false)}>
                  Hủy
                </button>
                <button type="button" class="btn" onClick={() => void sendReply()}>
                  Gửi
                </button>
              </div>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
