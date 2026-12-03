import assert from "node:assert/strict";
import { test } from "node:test";
import { estimate, smooth } from "../src/affect.js";

test("small changes from the reference face stay neutral", () => {
  const frame = estimate({ mouthSmileLeft: .12, mouthSmileRight: .12 },
    { mouthSmileLeft: .1, mouthSmileRight: .1 });
  assert.equal(frame.scores.joy, 0);
  assert.equal(frame.valence, 0);
  assert.equal(smooth([frame]).emotion, "calm");
});

test("an isolated smile still increases joy and positive valence", () => {
  const frame = estimate({ mouthSmileLeft: .45, mouthSmileRight: .45 }, {});
  assert.equal(smooth([frame]).emotion, "joy");
  assert(frame.valence > .5);
});

test("inner-brow raising and a lowered mouth outweigh incidental smiling", () => {
  const frame = estimate({
    browInnerUp: .5,
    mouthFrownLeft: .2, mouthFrownRight: .2,
    mouthSmileLeft: .3, mouthSmileRight: .3
  }, {});
  assert.equal(smooth([frame]).emotion, "sadness");
  assert(frame.scores.sadness > frame.scores.joy);
  assert(frame.valence < -.18);
});

test("outer-brow raising with wide eyes favors surprise", () => {
  const frame = estimate({
    browOuterUpLeft: .5, browOuterUpRight: .5,
    eyeWideLeft: .5, eyeWideRight: .5, jawOpen: .3
  }, {});
  assert.equal(smooth([frame]).emotion, "surprise");
  assert(frame.scores.sadness < .1);
});

test("removing a reference smile does not count as a new smile", () => {
  const frame = estimate({ mouthSmileLeft: .05, mouthSmileRight: .05 },
    { mouthSmileLeft: .3, mouthSmileRight: .3 });
  assert.equal(frame.scores.joy, 0);
});
