export const labels = { joy: "기쁨", sadness: "슬픔", surprise: "놀람", anger: "분노", tension: "긴장", calm: "평온" };
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const round = value => Number(value.toFixed(3));

const feature = {
  smile: ["mouthSmileLeft", "mouthSmileRight"],
  frown: ["mouthFrownLeft", "mouthFrownRight"],
  browDown: ["browDownLeft", "browDownRight"],
  innerBrowUp: ["browInnerUp"],
  outerBrowUp: ["browOuterUpLeft", "browOuterUpRight"],
  eyeWide: ["eyeWideLeft", "eyeWideRight"],
  press: ["mouthPressLeft", "mouthPressRight"],
  jaw: ["jawOpen"]
};

export function average(samples) {
  if (!samples.length) return null;
  const keys = Object.keys(samples[0]);
  return Object.fromEntries(keys.map(key => [key, samples.reduce((sum, sample) => sum + (sample[key] ?? 0), 0) / samples.length]));
}

export function estimate(blends, baseline) {
  const values = Object.fromEntries(Object.entries(feature).map(([name, keys]) => {
    const total = keys.reduce((sum, key) => sum + (blends[key] ?? 0) - (baseline[key] ?? 0), 0);
    // A small change from the reference face should not dominate the result.
    return [name, clamp((total / keys.length - .035) / .45)];
  }));
  const { smile, frown, browDown, innerBrowUp, outerBrowUp, eyeWide, press, jaw } = values;
  // Inner-brow raising and outer-brow raising carry different expression cues.
  const sadBrow = innerBrowUp * (1 - outerBrowUp * .65);
  const sadness = clamp(frown * .75 + sadBrow * .65);
  const anger = clamp(browDown * .63 + press * .28 + frown * .09);
  const tension = clamp(press * .45 + eyeWide * .32 + browDown * .23);
  // MouthSmile can also move during speech or a strained expression.
  const joy = smile * (1 - sadness * .85) * (1 - browDown * .4) * (1 - press * .3);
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
