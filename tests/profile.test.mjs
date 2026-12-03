import assert from "node:assert/strict";
import { test } from "node:test";
import { labels, smooth, summary } from "../src/affect.js";
import { ExpressionProfile } from "../src/profile.js";

const features = ["mouthSmileLeft", "mouthSmileRight", "browInnerUp", "browDownLeft",
  "eyeSquintLeft", "mouthPressLeft", "jawOpen", "eyeWideLeft"];
function expression(index) {
  const values = Object.fromEntries(features.map(key => [key, .02]));
  values[features[index + 2]] = .6;
  return values;
}
function registerAll(profile) {
  Object.keys(labels).forEach((label, index) =>
    profile.add(label, Array.from({ length: 24 }, () => expression(index))));
}

test("personal prediction waits for every label", () => {
  const profile = new ExpressionProfile();
  profile.add("calm", Array.from({ length: 24 }, () => expression(0)));
  assert.equal(profile.predict(expression(0)), null);
});

test("small held-out variations follow registered patterns", () => {
  const profile = new ExpressionProfile();
  registerAll(profile);
  Object.keys(labels).forEach((label, index) => {
    const heldOut = Object.fromEntries(Object.entries(expression(index)).map(([key, value]) => [key, value + .01]));
    const predicted = smooth([profile.predict(heldOut)]);
    assert.equal(predicted.emotion, label);
  });
});

test("a midpoint and unfamiliar expressions are withheld", () => {
  const profile = new ExpressionProfile();
  registerAll(profile);
  const a = expression(0), b = expression(1);
  const middle = Object.fromEntries(features.map(key => [key, (a[key] + b[key]) / 2]));
  const prediction = profile.predict(middle);
  assert(prediction.uncertain);
  assert.equal(smooth([prediction]).emotion, null);
  assert.equal(summary([{ ...prediction, emotion: null }], "positive").valence, null);
  assert(profile.predict(Object.fromEntries(features.map(key => [key, 1]))).uncertain);
});

test("duplicates and unstable registrations do not replace previous data", () => {
  const profile = new ExpressionProfile();
  profile.add("calm", Array.from({ length: 24 }, () => expression(0)));
  assert.throws(() => profile.add("sadness", Array.from({ length: 24 }, () => expression(0))), /비슷/);
  assert.throws(() => profile.add("sadness", Array.from({ length: 24 }, (_, i) => expression(i % 2))), /표정이 많이/);
  assert.equal(Object.keys(profile.templates).length, 1);
  profile.clear();
  assert.equal(Object.keys(profile.templates).length, 0);
});
