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
    demo: false, frameUpdatedAt: 1000, frame: { valence: -.4, arousal: .3, emotion: "sadness" },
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
