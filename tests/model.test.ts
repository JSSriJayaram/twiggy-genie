// The backup provider, with a fake fetch: nothing here calls Groq or Google.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ChatMessage, chatModel } from "../src/agent/model.js";

const stream = (chunk: object) => new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);

test("when Groq's limit is used up Gemini answers, and its tool call is sent back with its signature", async (t) => {
  const saved = { ...process.env };
  t.after(() => void (process.env = saved));
  Object.assign(process.env, { GROQ_API_KEY: "test", GEMINI_API_KEY: "test", GROQ_MODELS: "openai/a", GEMINI_MODELS: "gemini-b" });
  const sent: any[] = [];
  const signature = { google: { thought_signature: "abc" } };
  t.mock.method(globalThis, "fetch", async (url: string, init: { body: string }) => {
    sent.push({ url, body: JSON.parse(init.body) });
    if (url.includes("groq")) return new Response("", { status: 429 });
    const calls = ["search_dishes", "view_cart"].map((name) => ({ id: name, function: { name, arguments: "{}" }, extra_content: signature }));
    return stream({ choices: [{ delta: { tool_calls: calls } }] });
  });
  const model = chatModel()!;
  const reply = await model([{ role: "user", content: "hi" }], [], () => {});
  assert.equal(reply.model, "gemini-b");
  assert.deepEqual(reply.toolCalls.map((c) => c.function.name), ["search_dishes", "view_cart"]);
  assert.ok(!("include_reasoning" in sent[1].body));

  const history: ChatMessage[] = [{ role: "assistant", content: null, tool_calls: reply.toolCalls }];
  await model(history, [], () => {});
  assert.ok(!("extra_content" in sent[2].body.messages[0].tool_calls[0])); // Groq refuses the field
  assert.deepEqual(sent[3].body.messages[0].tool_calls[0].extra_content, signature);
});
