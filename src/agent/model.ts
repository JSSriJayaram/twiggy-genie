// The language model behind the chat. To use another provider, write another function of type Model
// and pass it to createApp(). Nothing else knows about Groq or Gemini.

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; content: string; tool_call_id: string };

// extra_content is Gemini's "thought signature": it must be sent back with the tool's result.
export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: object };
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: object } };

export type Reply = { model: string; text: string; toolCalls: ToolCall[]; promptTokens: number; completionTokens: number };

export type Model = (messages: ChatMessage[], tools: ToolSpec[], onText: (text: string) => void) => Promise<Reply>;

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
// Tried in this order. Each has its own free limit, so when one is used up the next one answers.
const GROQ_MODELS = "openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b";
const GEMINI_MODELS = "gemini-3.5-flash-lite,gemini-3.1-flash-lite";
// Google accepts this in place of a signature for a tool call that another model made.
const NO_SIGNATURE = { google: { thought_signature: "skip_thought_signature_validator" } };

/** Groq first, then Gemini. Null when there is no key, so the app still starts and only the chat is off. */
export function chatModel(): Model | null {
  const listed = (key: string | undefined, url: string, names: string) =>
    key ? names.split(",").map((model) => ({ key, url, model: model.trim() })) : [];
  const choices = [
    ...listed(process.env.GROQ_API_KEY, GROQ_URL, process.env.GROQ_MODELS || GROQ_MODELS),
    ...listed(process.env.GEMINI_API_KEY, GEMINI_URL, process.env.GEMINI_MODELS || GEMINI_MODELS),
  ];
  if (!choices.length) return null;

  return async (messages, tools, onText) => {
    let status = 0;
    for (const { key, url, model } of choices) {
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          model,
          messages: forProvider(messages, url === GEMINI_URL),
          tools,
          stream: true,
          stream_options: { include_usage: true },
          temperature: 0.2,
          max_completion_tokens: 1000,
          reasoning_effort: "low",
          // Keep the model's private thinking out of the answer. Only Groq knows these two.
          ...(url === GROQ_URL && (model.startsWith("openai/") ? { include_reasoning: false } : { reasoning_format: "hidden" })),
        }),
      });
      if (response.ok) return readStream(model, response.body!, onText);
      status = response.status;
      // The status only: never log the request, which carries the key.
      console.error(`Model ${model} answered with status ${status}`);
    }
    throw new ModelError(status);
  };
}

// One turn can start on one provider and finish on the other: Gemini needs a signature on every
// earlier tool call, and Groq refuses the field.
const forProvider = (messages: ChatMessage[], gemini: boolean) =>
  messages.map((m) =>
    m.role === "assistant" && m.tool_calls
      ? { ...m, tool_calls: m.tool_calls.map(({ extra_content, ...call }) => (gemini ? { ...call, extra_content: extra_content ?? NO_SIGNATURE } : call)) }
      : m,
  );

export class ModelError extends Error {
  constructor(readonly status: number) {
    super(`The model request failed with status ${status}`);
  }
}

// The answer arrives as "data: {json}" lines. Text is passed on at once; tool calls are collected.
async function readStream(model: string, body: ReadableStream<Uint8Array>, onText: (text: string) => void): Promise<Reply> {
  const reply: Reply = { model, text: "", toolCalls: [], promptTokens: 0, completionTokens: 0 };
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!; // the last line may be cut in half
    for (const line of lines) {
      if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
      const chunk = JSON.parse(line.slice(6));
      if (chunk.error) throw new ModelError(chunk.error.status_code ?? 500);
      if (chunk.usage) {
        reply.promptTokens = chunk.usage.prompt_tokens;
        reply.completionTokens = chunk.usage.completion_tokens;
      }
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) {
        reply.text += delta.content;
        onText(delta.content);
      }
      // A tool call may come whole or in pieces; "index" says which call a piece belongs to.
      for (const piece of delta?.tool_calls ?? []) {
        // Gemini may leave out "index"; each of its pieces is then a whole call.
        const call = (reply.toolCalls[piece.index ?? reply.toolCalls.length] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
        if (piece.extra_content) call.extra_content = piece.extra_content;
        call.id ||= piece.id ?? "";
        call.function.name += piece.function?.name ?? "";
        call.function.arguments += piece.function?.arguments ?? "";
      }
    }
  }
  return reply;
}
