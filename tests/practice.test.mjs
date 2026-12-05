import assert from "node:assert/strict";
import { test } from "node:test";
import { makeWarmup, warmupText } from "../src/gemini.js";

const context = { takeNumber: 3, intent: "속상함을 숨기기", feedback: "마지막 단어의 힘만 조금 빼보세요.",
  lines: [{ text: "나 괜찮아." }, { text: "오늘은 먼저 갈게." }] };
const practice = { goal: "말끝의 힘 조절하기", lineNumber: 2,
  steps: ["선택한 대사를 평소대로 한 번 읽으세요.", "마지막 단어의 힘만 조금 빼고 한 번 더 읽어 장면 의도에 맞는 쪽을 고르세요."], durationSeconds: 15 };

test("preparation request uses a structured exercise and current take feedback", async () => {
  const originalFetch = globalThis.fetch;
  let body;
  globalThis.fetch = async (_, request) => {
    body = JSON.parse(request.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(practice) }] } }] }));
  };
  try {
    const result = await makeWarmup("test-only", "현재 분석 변수", context, [{ kind: "user", text: "표정은 그대로 두고 싶어요" }]);
    assert.equal(result.lineNumber, 2);
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(body.generationConfig.responseSchema.required, ["goal", "lineNumber", "steps", "durationSeconds"]);
    assert.match(JSON.stringify(body.contents), /마지막 단어의 힘만/);
    assert.match(body.systemInstruction.parts[0].text, /대화에 대한 답장이 아니라/);
    assert.match(body.systemInstruction.parts[0].text, /정답이다/);
    const text = warmupText(result, context.lines);
    assert.match(text, /\*\*연습 목표:\*\*/);
    assert.match(text, /대사 2: “오늘은 먼저 갈게.”/);
    assert.match(text, /소요 시간:\*\* 약 15초/);
  } finally { globalThis.fetch = originalFetch; }
});

test("invalid line references and unusable exercise durations are rejected", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const invalid of [{ ...practice, lineNumber: 8 }, { ...practice, durationSeconds: 90 }, { ...practice, steps: ["연습해보세요"] }]) {
      globalThis.fetch = async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(invalid) }] } }] }));
      await assert.rejects(() => makeWarmup("test-only", "지침", context), /준비 연습의 형식/);
    }
  } finally { globalThis.fetch = originalFetch; }
});
