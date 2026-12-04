import assert from "node:assert/strict";
import { test } from "node:test";
import { coach, conversationTurns } from "../src/gemini.js";

test("history preserves corrections and merges neighboring coach responses", () => {
  const turns = conversationTurns([
    { kind: "feedback", text: "첫 테이크 피드백" },
    { kind: "user", text: "내가 긴장한 게 아니라 배역이 긴장한 거야" },
    { kind: "reply", text: "배역의 의도로 이해했어요" },
    { kind: "tool", text: "첫 문장 준비 연습" }
  ]);
  assert.equal(turns[0].role, "user");
  assert.match(turns[0].parts[0].text, /배역/);
  assert.equal(turns[1].role, "model");
  assert.equal(turns[1].parts.length, 2);
});

test("actual request contains history and the latest question exactly once", async () => {
  const previousFetch = globalThis.fetch;
  let body;
  globalThis.fetch = async (_, request) => {
    body = JSON.parse(request.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "그 의도에 맞춰 마지막 대사를 연습해 보세요." }] } }] }));
  };
  try {
    await coach("test-only", "코칭 지침", { reflection: "그럼 마지막 대사는?" }, [
      { kind: "user", text: "속상함을 숨기는 장면이에요" },
      { kind: "reply", text: "의도에 맞게 연습해 볼게요" }
    ]);
    assert.deepEqual(body.contents.map(turn => turn.role), ["user", "model", "user"]);
    assert.match(body.contents[0].parts[0].text, /속상함/);
    assert.match(body.contents[2].parts[0].text, /마지막 대사/);
    assert.equal(JSON.stringify(body).split("그럼 마지막 대사는?").length - 1, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("a trailing user turn is merged into the next request", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (_, request) => {
    const body = JSON.parse(request.body);
    assert.equal(body.contents.length, 1);
    assert.equal(body.contents[0].parts.length, 2);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "코칭" }] } }] }));
  };
  try {
    await coach("test-only", "지침", { reflection: "이어서 질문" }, [{ kind: "user", text: "이전 질문" }]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
