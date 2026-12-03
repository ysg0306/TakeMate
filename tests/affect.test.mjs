import assert from "node:assert/strict";
import { test } from "node:test";
import { estimate, mouthCurve, smooth } from "../src/affect.js";

test("small changes from the reference face stay neutral", () => {
  const frame = estimate({ mouthSmileLeft: .12, mouthSmileRight: .12 },
    { mouthSmileLeft: .1, mouthSmileRight: .1 });
  assert.equal(frame.scores.joy, 0);
  assert.equal(frame.valence, 0);
  assert.equal(smooth([frame]).emotion, "calm");
});

test("a bilateral smile with raised corners increases joy and positive valence", () => {
  const frame = estimate({ mouthSmileLeft: .5, mouthSmileRight: .5, mouthCurve: -.06 }, { mouthCurve: 0 });
  assert.equal(smooth([frame]).emotion, "joy");
  assert(frame.valence > .5);
});

test("large smile model scores without raised corners do not create joy", () => {
  const frame = estimate({ mouthSmileLeft: .8, mouthSmileRight: .8, mouthCurve: 0 }, { mouthCurve: 0 });
  assert.equal(frame.scores.joy, 0);
  assert.equal(smooth([frame]).emotion, "calm");
});

test("one moving mouth corner cannot produce dominant joy", () => {
  const frame = estimate({ mouthSmileLeft: .8, mouthSmileRight: .12, mouthCurve: -.06 }, { mouthCurve: 0 });
  assert.equal(frame.scores.joy, 0);
});

test("missing mouth geometry keeps smile interpretation conservative", () => {
  const frame = estimate({ mouthSmileLeft: .8, mouthSmileRight: .8 }, {});
  assert(frame.scores.joy <= .25);
  assert.equal(smooth([frame]).emotion, "calm");
});

test("anger cues outweigh simultaneous smile signals and mouth curvature", () => {
  const frame = estimate({
    mouthSmileLeft: .65, mouthSmileRight: .65, mouthCurve: -.06,
    browDownLeft: .5, browDownRight: .5,
    eyeSquintLeft: .35, eyeSquintRight: .35,
    mouthPressLeft: .3, mouthPressRight: .3
  }, { mouthCurve: 0 });
  assert.equal(smooth([frame]).emotion, "anger");
  assert(frame.scores.anger > frame.scores.joy);
  assert(frame.valence < 0);
});

test("inner brow and eye tension support sadness without lowered mouth corners", () => {
  const frame = estimate({
    browInnerUp: .3, eyeSquintLeft: .4, eyeSquintRight: .4,
    mouthSmileLeft: .5, mouthSmileRight: .5, mouthCurve: -.02
  }, { mouthCurve: 0 });
  assert.equal(smooth([frame]).emotion, "sadness");
  assert(frame.valence < 0);
});

test("squinting alone does not imply sadness", () => {
  const frame = estimate({ eyeSquintLeft: .5, eyeSquintRight: .5 }, {});
  assert.equal(frame.scores.sadness, 0);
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

test("lowered mouth corners support sadness when the blendshape misses them", () => {
  const frame = estimate({
    mouthCurve: .08, mouthSmileLeft: .2, mouthSmileRight: .2
  }, { mouthCurve: .01 });
  assert.equal(smooth([frame]).emotion, "sadness");
  assert(frame.valence < -.18);
});

test("subtle inner-brow movement can contribute with a small mouth frown", () => {
  const frame = estimate({ browInnerUp: .23, mouthFrownLeft: .08, mouthFrownRight: .08 }, {});
  assert.equal(smooth([frame]).emotion, "sadness");
});

test("mouth curvature compensates for image aspect ratio and head roll", () => {
  const points = Array.from({ length: 478 }, () => ({ x: .5, y: .5 }));
  points[33] = { x: .3, y: .3 };
  points[263] = { x: .7, y: .3 };
  points[61] = { x: .4, y: .65 };
  points[291] = { x: .6, y: .65 };
  points[13] = { x: .5, y: .59 };
  points[14] = { x: .5, y: .61 };
  const baseline = mouthCurve(points);
  const angle = .3;
  const rotated = points.map(({ x, y }) => ({
    x: ((x - .5) * Math.cos(angle) - (y - .5) * Math.sin(angle) + .5) / 2,
    y: (x - .5) * Math.sin(angle) + (y - .5) * Math.cos(angle) + .5
  }));
  assert(Math.abs(mouthCurve(rotated, 2) - baseline) < .0001);
  assert.equal(mouthCurve([]), null);
});
