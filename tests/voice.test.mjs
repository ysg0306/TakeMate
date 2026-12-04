import assert from "node:assert/strict";
import { test } from "node:test";
import { audioQuality, resamplePCM, voiceOutput, voiceSummary } from "../src/voice-math.js";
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
});

test("coaching keeps face and voice variables distinct and handles a missing microphone", () => {
  const face = { valence: -.4, arousal: .1, currentEmotion: "슬픔", isIncongruent: true };
  const prompt = coachingPrompt("연기", face, { available: true, valence: .3, arousal: .8 });
  assert.match(prompt, /Valence = -0.4/);
  assert.match(prompt, /음성 Valence = 0.3/);
  assert.match(coachingPrompt("연기", face), /음성 분석 여부 = false/);
});
