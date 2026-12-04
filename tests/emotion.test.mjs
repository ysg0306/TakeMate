import assert from "node:assert/strict";
import { test } from "node:test";
import { labels, modelOrder, modelOutput, smooth, summary } from "../src/affect.js";
import { faceBounds, rgbTensor } from "../src/emotion.js";
import { Vision } from "../src/vision.js";

test("native output indices stay intact while seven visible probabilities remain unmodified", () => {
  modelOrder.forEach((name, index) => {
    const output = new Float32Array(10);
    output[index] = 8;
    output[8] = -.4;
    output[9] = .7;
    const result = modelOutput(output);
    assert.equal(smooth([result]).emotion, name === "contempt" ? null : name);
    assert.equal(result.scores.contempt, undefined);
    assert.equal(Object.keys(result.scores).length, 7);
    const retainedMass = Object.values(result.scores).reduce((a, b) => a + b);
    const expectedMass = name === "contempt" ? 7 / (Math.exp(8) + 7) : (Math.exp(8) + 6) / (Math.exp(8) + 7);
    assert(Math.abs(retainedMass - expectedMass) < 1e-6);
    assert(Math.abs(result.valence + .4) < 1e-6);
    assert(Math.abs(result.arousal - .7) < 1e-6);
  });
});

test("excluded contempt never becomes joy or enters the coaching summary", () => {
  const result = smooth([modelOutput([0, 10, 0, 0, 0, 0, 0, 0, -.3, .2])]);
  assert.equal(result.emotion, null);
  assert(result.uncertain);
  assert(result.scores.joy < .001);
  assert.equal(labels.contempt, undefined);
  const report = summary(Array.from({ length: 4 }, () => ({ ...result, emotion: "contempt" })), "negative");
  assert.equal(report.currentEmotion, null);
});

test("ambiguous logits retain every probability and continuous V/A", () => {
  const result = smooth([modelOutput([1, 1, 1, 1, 1, 1, 1, 1, -.2, .1])]);
  assert(result.uncertain);
  assert.equal(result.emotion, null);
  assert(Object.values(result.scores).every(value => value === .125));
  const report = summary(Array.from({ length: 4 }, () => result), "positive");
  assert.equal(report.currentEmotion, null);
  assert.equal(report.valence, -.2);
  assert.equal(report.isIncongruent, true);
});

test("bad model output fails explicitly", () => {
  assert.throws(() => modelOutput([0, 0]));
  assert.throws(() => modelOutput([0, 0, 0, 0, 0, 0, 0, Infinity, 0, 0]));
});

test("RGB pixels use upstream normalization and channel-first layout", () => {
  const plane = 224 * 224;
  const pixels = new Uint8ClampedArray(plane * 4);
  for (let pixel = 0; pixel < plane; pixel++) {
    pixels.set([255, 128, 0, 255], pixel * 4);
  }
  const data = rgbTensor(pixels);
  assert.equal(data.length, 3 * plane);
  assert(Math.abs(data[0] - (1 - .485) / .229) < 1e-6);
  assert(Math.abs(data[plane] - (128 / 255 - .456) / .224) < 1e-6);
  assert(Math.abs(data[plane * 2] - (0 - .406) / .225) < 1e-6);
  assert.throws(() => rgbTensor(new Uint8Array(4)));
});

test("face crops are bounded and small or missing faces are withheld", () => {
  assert.equal(faceBounds([], 640, 480), null);
  assert.equal(faceBounds([{ x: .5, y: .5 }, { x: .51, y: .51 }], 640, 480), null);
  const box = faceBounds([{ x: -.02, y: .1 }, { x: .4, y: 1.1 }], 640, 480);
  assert.equal(box.x, 0);
  assert.equal(box.y + box.height, 480);
  assert(box.width > 200);
});

test("late inference cannot repopulate the UI after the camera stops", async () => {
  const previousRaf = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  try {
    const frames = [];
    const video = { readyState: 2, currentTime: 1, videoWidth: 640, videoHeight: 480 };
    const context = { clearRect() {}, fillRect() {} };
    const canvas = { width: 640, height: 480, getContext: () => context };
    const vision = new Vision(video, canvas, value => frames.push(value), () => {});
    vision.status = "ready";
    const points = [{ x: .3, y: .2 }, { x: .6, y: .8 }];
    vision.detector = { detectForVideo: () => ({ faceLandmarks: [points] }) };
    let resolve;
    vision.classifier = { predict: () => new Promise(done => { resolve = done; }) };
    vision.tick(1000);
    assert(vision.inferencePending);
    vision.stop();
    resolve(modelOutput([0, 0, 0, 0, 8, 0, 0, 0, .6, .4]));
    await new Promise(done => setImmediate(done));
    assert.deepEqual(frames, [null]);
    assert.equal(vision.status, "off");
  } finally {
    globalThis.requestAnimationFrame = previousRaf;
    globalThis.cancelAnimationFrame = previousCancel;
  }
});
