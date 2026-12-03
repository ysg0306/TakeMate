export const labels = { joy: "기쁨", sadness: "슬픔", surprise: "놀람", anger: "분노", tension: "긴장", calm: "평온" };
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const round = value => Number(value.toFixed(3));

const feature = {
  smileLeft: ["mouthSmileLeft"],
  smileRight: ["mouthSmileRight"],
  frown: ["mouthFrownLeft", "mouthFrownRight"],
  browDown: ["browDownLeft", "browDownRight"],
  innerBrowUp: ["browInnerUp"],
  outerBrowUp: ["browOuterUpLeft", "browOuterUpRight"],
  eyeWide: ["eyeWideLeft", "eyeWideRight"],
  eyeSquint: ["eyeSquintLeft", "eyeSquintRight"],
  press: ["mouthPressLeft", "mouthPressRight"],
  jaw: ["jawOpen"]
};

export function average(samples) {
  if (!samples.length) return null;
  const keys = Object.keys(samples[0]);
  return Object.fromEntries(keys.map(key => [key, samples.reduce((sum, sample) => sum + (sample[key] ?? 0), 0) / samples.length]));
}

export function mouthCurve(points, aspectRatio = 1) {
  if (!points?.[291] || !points[13] || !points[14] || !points[33] || !points[263]) return null;
  const vector = (a, b) => ({ x: (b.x - a.x) * aspectRatio, y: b.y - a.y });
  const mouth = vector(points[61], points[291]);
  const length = Math.hypot(mouth.x, mouth.y);
  const eyes = vector(points[33], points[263]);
  const scale = Math.hypot(eyes.x, eyes.y);
  if (length < .001 || scale < .001) return null;
  const center = { x: (points[13].x + points[14].x) / 2, y: (points[13].y + points[14].y) / 2 };
  const corner = { x: (points[61].x + points[291].x) / 2, y: (points[61].y + points[291].y) / 2 };
  const offset = vector(center, corner);
  const orientation = mouth.x >= 0 ? 1 : -1;
  return ((offset.y * mouth.x - offset.x * mouth.y) * orientation) / (length * scale);
}

export function diagnosticFeatures(blends, baseline) {
  const result = Object.fromEntries(Object.entries(feature).map(([name, keys]) => [name, {
    current: keys.reduce((sum, key) => sum + (blends[key] ?? 0), 0) / keys.length,
    reference: keys.reduce((sum, key) => sum + (baseline[key] ?? 0), 0) / keys.length
  }]));
  result.mouthCurve = { current: blends.mouthCurve ?? null, reference: baseline.mouthCurve ?? null };
  return result;
}

export function estimate(blends, baseline) {
  const values = Object.fromEntries(Object.entries(feature).map(([name, keys]) => {
    const total = keys.reduce((sum, key) => sum + (blends[key] ?? 0) - (baseline[key] ?? 0), 0);
    // A small change from the reference face should not dominate the result.
    const subtleFeature = name === "frown" || name === "innerBrowUp";
    const threshold = subtleFeature ? .015 : .035;
    const range = subtleFeature ? .25 : .45;
    return [name, clamp((total / keys.length - threshold) / range)];
  }));
  const { frown, browDown, innerBrowUp, outerBrowUp, eyeWide, eyeSquint, press, jaw } = values;
  // Inner-brow raising and outer-brow raising carry different expression cues.
  const sadBrow = innerBrowUp * (1 - outerBrowUp * .65);
  const hasCurvature = Number.isFinite(blends.mouthCurve) && Number.isFinite(baseline.mouthCurve);
  const curvatureChange = hasCurvature
    ? blends.mouthCurve - baseline.mouthCurve : 0;
  const loweredCorners = clamp((curvatureChange - .008) / .055) * (1 - jaw * .7);
  // Eye tension contributes with inner-brow movement. Squinting alone is ambiguous.
  const crying = Math.min(innerBrowUp, Math.max(eyeSquint, browDown));
  const sadness = clamp(Math.max(frown, loweredCorners) * .75 + sadBrow * .65 + crying * .4);
  const anger = clamp(browDown * .63 + press * .28 + Math.min(browDown, eyeSquint) * .3 + frown * .09);
  const tension = clamp(press * .45 + eyeWide * .32 + browDown * .23);
  // Require bilateral movement above the reference and a visible upward curve.
  // Without geometry, keep this cue weak enough to avoid a dominant joy label.
  const smileEvidence = Math.min(...["mouthSmileLeft", "mouthSmileRight"].map(name => {
    const current = blends[name] ?? 0;
    const change = current - (baseline[name] ?? 0);
    return Math.min(clamp((change - .06) / .4), clamp((current - .18) / .4));
  }));
  const raisedCorners = hasCurvature ? clamp((-curvatureChange - .006) / .035) : .25;
  const conflictingExpression = Math.max(sadness, anger);
  const joy = smileEvidence * raisedCorners * (1 - conflictingExpression) ** 2;
  const activity = eyeWide * .38 + outerBrowUp * .25 + browDown * .18 + press * .12 + jaw * .07;
  const scores = {
    joy,
    sadness,
    surprise: clamp(eyeWide * .48 + outerBrowUp * .35 + jaw * .17),
    anger,
    tension,
    calm: clamp(.64 - Math.max(activity, joy, sadness, anger, tension) * .88)
  };
  return {
    scores,
    valence: clamp(joy * .96 - sadness * .85 - browDown * .29 - press * .22, -1, 1),
    arousal: clamp(activity * 2 - .26, -1, 1)
  };
}

export function smooth(frames) {
  if (!frames.length) return null;
  if (frames.filter(frame => frame.uncertain).length >= Math.ceil(frames.length / 2)) {
    return { scores: Object.fromEntries(Object.keys(labels).map(key => [key, 0])), valence: null, arousal: null, emotion: null, uncertain: true };
  }
  frames = frames.filter(frame => !frame.uncertain);
  const geometry = average(frames.map(({ valence, arousal }) => ({ valence, arousal })));
  const scores = average(frames.map(frame => frame.scores));
  const emotion = Object.keys(labels).reduce((best, key) => scores[key] > scores[best] ? key : best, "calm");
  return { ...geometry, scores, emotion };
}

export function matchDirection(direction, valence) {
  if (!["positive", "negative"].includes(direction) || !Number.isFinite(valence) || Math.abs(valence) < .18) return null;
  return (direction === "positive") !== (valence > 0);
}

export function summary(samples, direction) {
  const usable = samples.filter(sample => Number.isFinite(sample.valence));
  if (usable.length < 3) return { currentEmotion: null, valence: null, arousal: null, isIncongruent: null };
  const mean = average(usable.map(({ valence, arousal }) => ({ valence, arousal })));
  const count = Object.fromEntries(Object.keys(labels).map(key => [key, 0]));
  for (const sample of usable) if (sample.emotion in count) count[sample.emotion]++;
  const emotion = Object.keys(labels).reduce((best, key) => count[key] > count[best] ? key : best, "calm");
  return { currentEmotion: labels[emotion], valence: round(mean.valence), arousal: round(mean.arousal), isIncongruent: matchDirection(direction, mean.valence) };
}

export function demoEstimate(take, line, elapsed) {
  const v = take === 1 ? [-.68, -.42, -.37] : [-.52, -.29, -.2];
  const a = take === 1 ? [.56, .42, .22] : [.38, .29, .1];
  const valence = clamp(v[line % 3] + Math.sin(elapsed * 2) * .05, -1, 1);
  const arousal = clamp(a[line % 3] + Math.cos(elapsed * 3) * .04, -1, 1);
  const emotion = line === 2 && take === 2 ? "calm" : take === 1 ? "tension" : "sadness";
  return { valence, arousal, emotion, scores: {
    joy: .12, sadness: take === 1 ? .49 : .57, surprise: .23, anger: .24,
    tension: take === 1 ? .7 : .36, calm: emotion === "calm" ? .72 : .35
  } };
}
