import assert from "node:assert/strict";
import { test } from "node:test";
import { audioQuality, resamplePCM, voiceOutput, voiceSummary, koreanOutput, toneLabel } from "../src/voice-math.js";
import { Voice } from "../src/voice.js";
import { coachingPrompt } from "../src/gemini.js";

test("resampling preserves duration and DC amplitude at 44.1 and 48 kHz", () => {
  for (const rate of [44100, 48000]) {
    const output = resamplePCM(new Float32Array(rate).fill(.25), rate);
    assert.equal(output.length, 16000);
    assert.ok(output.every(value => Math.abs(value - .25) < 1e-6));
  }
});

test("silence, brief audio and severe clipping cannot produce emotion estimates", () => {
  assert.equal(audioQuality(new Float32Array(48000)).usable, false);
  assert.equal(audioQuality(new Float32Array(8000).fill(.1)).usable, false);
  assert.equal(audioQuality(new Float32Array(48000).fill(1)).usable, false);
  const speechLike = Float32Array.from({ length: 48000 }, (_, i) => .1 * Math.sin(i * .1));
  assert.equal(audioQuality(speechLike).usable, true);
});

test("voice output uses upstream A/D/V order with no invented class probabilities", () => {
  const output = voiceOutput([.8, .6, .2]);
  assert.ok(Math.abs(output.arousal - .6) < 1e-6);
  assert.ok(Math.abs(output.valence + .6) < 1e-6);
  assert.equal(output.dominance, .6);
  assert.equal(output.scores, undefined);
  assert.throws(() => voiceOutput([NaN, .4, .2]));
});

test("Korean logits follow checkpoint label order and ambiguous scores remain visible", () => {
  for (const [index, emotion] of ["joy", "sadness", "anger", "calm"].entries()) {
    const logits = [-2, -2, -2, -2];
    logits[index] = 3;
    const frame = koreanOutput(logits);
    assert.equal(frame.emotion, emotion);
    assert.ok(Math.abs(Object.values(frame.scores).reduce((a, b) => a + b, 0) - 1) < 1e-6);
  }
  const mixed = koreanOutput([1, 1, 1, 1]);
  assert.equal(mixed.emotion, null);
  assert.equal(mixed.scores.joy, .25);
  assert.match(toneLabel(mixed), /보류/);
  assert.throws(() => koreanOutput([1, 2, NaN, 4]));
});

test("Korean classification is summarized independently of auxiliary valence", () => {
  const frame = { ...voiceOutput([.8, .5, .8]), ...koreanOutput([-3, -3, 4, -3]), duration: 3 };
  const summary = voiceSummary([frame]);
  assert.equal(summary.currentEmotion, "분노");
  assert.ok(summary.valence > 0);
  assert.equal(summary.coordinatesModel, "Wav2Small2.0");
  assert.ok(summary.scores.anger > .9);
});

test("voice summaries weight unique windows by duration and omit silence", () => {
  const result = voiceSummary([{ valence: -.5, arousal: .5, duration: 3 }, { valence: .5, arousal: -.5, duration: 1 }, { valence: null, arousal: null }]);
  assert.equal(result.windows, 2);
  assert.equal(result.valence, -.25);
  assert.equal(result.arousal, .25);
  assert.equal(voiceSummary([]).available, false);
});

test("a stopped microphone cannot publish a late inference", async () => {
  let resolve;
  const values = [];
  const voice = new Voice(value => values.push(value), () => {});
  voice.context = { sampleRate: 16000, close: async () => {} };
  voice.chunks = [new Float32Array(16000).fill(.1)];
  voice.length = 16000;
  voice.request = () => new Promise(done => { resolve = done; });
  const task = voice.analyze();
  voice.stop();
  resolve({ valence: .9, arousal: .9 });
  await task;
  assert.deepEqual(values, [null]);
});

test("changing scenes withholds the previous line's pending voice inference", async () => {
  let resolve;
  const values = [];
  const voice = new Voice(value => values.push(value), () => {});
  voice.context = { sampleRate: 16000 };
  voice.chunks = [new Float32Array(16000).fill(.1)];
  voice.length = 16000;
  voice.request = () => new Promise(done => { resolve = done; });
  const task = voice.analyze();
  voice.resetWindow();
  resolve({ valence: .9, arousal: .9 });
  await task;
  assert.equal(values.length, 0);
  assert.equal(voice.status, "listening");
  assert.equal(voice.inFlight, null);
});

test("coaching keeps face and voice variables distinct and handles a missing microphone", () => {
  const face = { valence: -.4, arousal: .1, currentEmotion: "슬픔", isIncongruent: true };
  const prompt = coachingPrompt("연기", face, { available: true, valence: .3, arousal: .8 });
  assert.match(prompt, /Valence = -0.4/);
  assert.match(prompt, /음성 Valence = 0.3/);
  assert.match(coachingPrompt("연기", face), /음성 분석 여부 = false/);
});

test("short speech is analyzed after a pause without holding a three-second voice", () => {
  const voice = new Voice(() => {}, () => {});
  voice.context = { sampleRate: 16000 };
  let calls = 0;
  voice.analyze = () => { calls++; };
  for (let i = 0; i < 10; i++) voice.capture(new Float32Array(1600));
  assert.equal(voice.length, 0);
  for (let i = 0; i < 8; i++) voice.capture(new Float32Array(1600).fill(.1));
  for (let i = 0; i < 3; i++) voice.capture(new Float32Array(1600));
  assert.equal(calls, 0);
  voice.capture(new Float32Array(1600));
  assert.equal(calls, 1);
  assert.ok(voice.length / 16000 < 3);
});
