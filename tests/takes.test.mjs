import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const source = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const feedbackSource = source.slice(source.indexOf("async function requestFeedback("), source.indexOf("function ensureKey()"));

test("each take requests its own feedback with the preceding take and its advice", async () => {
  const takes = Array.from({ length: 4 }, (_, i) => ({ marker: i + 1 }));
  const calls = [];
  const context = {
    state: { takes, script: { intent: "괜찮은 척하기" }, messages: [] },
    busy: false, activeTake: null, advancing: false, key: "test-only",
    ensureKey: () => true, takeSegments: take => [{ number: 1, marker: take.marker, voice: {} }],
    selectAlignment: rows => rows[0], coachingPrompt: () => "지침",
    coach: async (key, prompt, payload) => { calls.push(payload); return "제안 " + payload.takeNumber; },
    run: async (status, operation, failure) => { try { await operation(); } catch { failure(); } },
    logChat() {}, logEvent() {}
  };
  runInNewContext(feedbackSource, context);
  for (let i = 0; i < 4; i++) await runInNewContext(`requestFeedback(${i})`, context);
  assert.deepEqual(calls.map(call => call.takeNumber), [1, 2, 3, 4]);
  assert.equal(calls[0].previousTake, null);
  assert.equal(calls[3].segments[0].marker, 4);
  assert.equal(calls[3].previousTake.segments[0].marker, 3);
  assert.equal(calls[3].previousTake.feedback, "제안 3");
  assert.equal(takes[3].feedback, "제안 4");
});

test("a failed older take can be retried without replacing another take's feedback", async () => {
  const takes = [{ feedback: "기존 1" }, { feedback: "기존 2" }, {}];
  let fails = true;
  const context = {
    state: { takes, script: { intent: "장면" }, messages: [] },
    busy: false, activeTake: null, advancing: false, key: "test-only",
    ensureKey: () => true, takeSegments: () => [{ voice: {} }], selectAlignment: rows => rows[0], coachingPrompt: () => "지침",
    coach: async () => { if (fails) throw new Error("network"); return "테이크 3 재시도 완료"; },
    run: async (_, operation, failure) => { try { await operation(); } catch { failure(); } }, logChat() {}, logEvent() {}
  };
  runInNewContext(feedbackSource, context);
  await runInNewContext("requestFeedback(2)", context);
  assert.equal(takes[2].feedbackFailed, true);
  fails = false;
  await runInNewContext("requestFeedback()", context);
  assert.equal(takes[2].feedbackFailed, false);
  assert.equal(takes[2].feedback, "테이크 3 재시도 완료");
  assert.equal(takes[0].feedback, "기존 1");
});

test("reflection refers to the latest take even after an older feedback is retried", async () => {
  const handlers = {};
  const input = { value: "말끝을 바꿔봤어요" };
  let payload, pending;
  const context = {
    $: id => id === "reflection" ? input : (handlers[id] ??= {}),
    state: { takes: [{ feedback: "오래된 테이크" }, { feedback: "최신 테이크" }],
      script: { intent: "괜찮은 척" }, messages: [{ kind: "feedback", text: "재요청된 오래된 테이크" }] },
    busy: false, key: "test-only", reflectionSamples: [], reflectionVoiceSamples: [],
    ensureKey: () => true, voice: { flush: async () => {} }, classify: async () => "uncertain",
    summary: () => ({}), voiceSummary: () => ({}), coachingPrompt: () => "지침",
    coach: async (_, __, value) => { payload = value; return "답변"; },
    run: (_, operation) => { pending = operation(); }, logChat() {}, logEvent() {}
  };
  const handler = source.slice(source.indexOf('$("chat-form").onsubmit'), source.indexOf('$("warmup").onclick'));
  runInNewContext(handler, context);
  handlers["chat-form"].onsubmit({ preventDefault() {} });
  await pending;
  assert.equal(payload.previousFeedback, "최신 테이크");
});
