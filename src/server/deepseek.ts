import { z } from "zod";

const toolCall = z.object({
  id: z.string().min(1),
  type: z.literal("function"),
  function: z.object({ name: z.string(), arguments: z.string().max(100_000) }),
});
const completion = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({
      content: z.string().nullable().optional(),
      tool_calls: z.array(toolCall).optional(),
    }),
  })).min(1),
});

export function deepSeekConfig() {
  const { LLM_ENDPOINT, LLM_APIKEY, LLM_MODEL_ID } = process.env;
  if (!LLM_ENDPOINT?.trim() || !LLM_APIKEY?.trim() || !LLM_MODEL_ID?.trim()) {
    throw new Error("Cấu hình LLM_ENDPOINT, LLM_APIKEY và LLM_MODEL_ID ở backend để dùng DeepSeek.");
  }
  const endpoint = URL.parse(LLM_ENDPOINT.trim());
  if (!endpoint || endpoint.username || endpoint.password || endpoint.hash ||
    (endpoint.protocol !== "https:" &&
    !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)))) {
    throw new Error("LLM_ENDPOINT phải là URL HTTPS hoặc HTTP cục bộ.");
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, "");
  if (!endpoint.pathname.endsWith("/chat/completions")) endpoint.pathname += "/chat/completions";
  return { endpoint, key: LLM_APIKEY.trim(), model: LLM_MODEL_ID.trim() };
}

export type DeepSeekConfig = ReturnType<typeof deepSeekConfig>;

export function redact(text: string, key: string): string {
  const escaped = JSON.stringify(key).slice(1, -1);
  const safe = text.replaceAll(key, "[đã ẩn]");
  return escaped === key ? safe : safe.replaceAll(escaped, "[đã ẩn]");
}

export async function deepSeekCompletion(
  cfg: DeepSeekConfig, messages: unknown[], tools: unknown[], signal?: AbortSignal, allowTools = true,
) {
  let response: Response;
  const requestTimeout = AbortSignal.timeout(60_000);
  try {
    response = await fetch(cfg.endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer " + cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: cfg.model, messages,
        ...(tools.length ? { tools, ...(allowTools ? {} : { tool_choice: "none" }) } : {}),
        thinking: { type: "disabled" }, max_tokens: 4096,
      }),
      signal: signal ? AbortSignal.any([signal, requestTimeout]) : requestTimeout,
      redirect: "error",
    });
  } catch {
    throw new Error("Không nhận được phản hồi từ dịch vụ LLM. Kiểm tra kết nối rồi thử lại.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Dịch vụ LLM trả HTTP " + response.status + ".");
  }
  const result = completion.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new Error("Phản hồi LLM không đúng định dạng Chat Completions.");
  return result.data.choices[0]!;
}
