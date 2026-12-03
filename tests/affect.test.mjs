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
