import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

const source = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const sampleSource = source.slice(source.indexOf("function sample(time)"), source.indexOf("function updateFrame"));
const tickSource = source.slice(source.indexOf("function tick()"), source.indexOf("setInterval(tick"));

test("session sampling continues between takes and withholds stale camera data", () => {
  let now = 1000;
  const context = {
    performance: { now: () => now }, round: value => value,
    frameUpdatedAt: 1000, frame: { valence: -.4, arousal: .3, emotion: "sadness" },
    currentLine: 0, startedAt: 0, activeTake: null,
    state: { script: {}, sessionSamples: [], phase: "소감 대화" },
    chartTime: 0, voiceFrame: null, persist() {}, renderTimeline() {}, renderVoice() {}
  };
  runInNewContext(sampleSource + tickSource + "tick()", context);
  assert.equal(context.state.sessionSamples[0].valence, -.4);
  now = 2200;
  runInNewContext("tick()", context);
  assert.equal(context.state.sessionSamples.length, 2);
  assert.equal(context.state.sessionSamples[1].phase, "소감 대화");
  now = 3400;
  runInNewContext("tick()", context);
  assert.equal(context.state.sessionSamples[2].valence, null);
  assert.equal(context.state.sessionSamples[2].arousal, null);
});

test("legacy feedback migration cannot assign a later take's advice to failed take one", () => {
  const migration = source.slice(source.indexOf("// Older sessions"), source.indexOf('let key = ""'));
  const context = { state: { takes: [{ feedbackFailed: true }, { feedback: "테이크 2 조언" }],
    messages: [{ kind: "feedback", speaker: "연기 코치 · 테이크 2", text: "테이크 2 조언" }] } };
  runInNewContext(migration, context);
  assert.equal(context.state.takes[0].feedback, undefined);
  context.state.takes[0].feedbackFailed = false;
  runInNewContext(migration, context);
  assert.equal(context.state.takes[0].feedback, undefined);
  context.state.messages = [{ kind: "feedback", speaker: "연기 코치", text: "구버전 첫 테이크" }];
  runInNewContext(migration, context);
  assert.equal(context.state.takes[0].feedback, "구버전 첫 테이크");
});

test("reload timeline resumes after the latest voice sample as well as face and events", () => {
  const elapsedSource = source.slice(source.indexOf("function sessionElapsed("), source.indexOf("let startedAt ="));
  const context = { session: { events: [{ elapsed: 4 }], sessionSamples: [{ t: 5 }], sessionVoiceSamples: [{ t: 5.8 }] } };
  assert.equal(runInNewContext(elapsedSource + "sessionElapsed(session)", context), 5.8);
});

test("restoring a session repairs missing sample arrays and does not resume an interrupted phase", () => {
  const loader = source.slice(source.indexOf("const empty ="), source.indexOf("let state ="));
  const saved = { analysisVersion: "current", script: { lines: [{ text: "대사" }] }, takes: [{}], messages: [], events: [],
    sessionSamples: null, sessionVoiceSamples: "bad", phase: "테이크 2" };
  const context = { analysisVersion: "current", analysisChanged: false, storageKey: "test-session",
    sessionStorage: { getItem: () => JSON.stringify(saved) } };
  const restored = runInNewContext(loader + "loadSession()", context);
  assert.equal(restored.sessionSamples.length, 0);
  assert.equal(restored.sessionVoiceSamples.length, 0);
  assert.equal(restored.phase, "피드백·소감");
  saved.script.lines = null;
  assert.equal(runInNewContext("loadSession()", context).script, null);
  saved.analysisVersion = "older";
  assert.equal(runInNewContext("loadSession()", context).script, null);
});
