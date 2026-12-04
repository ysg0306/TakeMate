export const labels = {
  joy: "기쁨", sadness: "슬픔", surprise: "놀람", anger: "분노",
  tension: "두려움", calm: "중립", disgust: "혐오"
};
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const round = value => Number(value.toFixed(3));
export const modelOrder = ["anger", "contempt", "disgust", "tension", "joy", "calm", "sadness", "surprise"];

export function average(samples) {
  if (!samples.length) return null;
  return Object.fromEntries(Object.keys(samples[0]).map(key =>
    [key, samples.reduce((sum, sample) => sum + sample[key], 0) / samples.length]));
}

// EmotiEffLib's enet_b0_8_va_mtl outputs eight logits, valence, then arousal.
export function modelOutput(output) {
  if (output.length !== 10 || !Array.from(output).every(Number.isFinite)) {
    throw new Error("표정 모델의 출력 형식을 확인하지 못했어요.");
  }
  const peak = Math.max(...output.slice(0, 8));
  const weights = Array.from(output.slice(0, 8), value => Math.exp(value - peak));
  const total = weights.reduce((sum, value) => sum + value, 0);
  return {
    // Preserve the pretrained eight-way probabilities; omit contempt without
    // redistributing its mass or changing the model's native output indices.
    scores: Object.fromEntries(modelOrder.map((name, index) => [name, weights[index] / total]).filter(([name]) => name in labels)),
    valence: clamp(output[8], -1, 1),
    arousal: clamp(output[9], -1, 1)
  };
}

export function smooth(frames) {
  if (!frames.length) return null;
  const coordinates = average(frames.map(({ valence, arousal }) => ({ valence, arousal })));
  const scores = average(frames.map(frame => frame.scores));
  const ranked = Object.keys(labels).sort((a, b) => scores[b] - scores[a]);
  const uncertain = scores[ranked[0]] < .45 || scores[ranked[0]] - scores[ranked[1]] < .1;
  return { ...coordinates, scores, emotion: uncertain ? null : ranked[0], candidates: ranked.slice(0, 2), uncertain };
}

export function matchDirection(direction, valence) {
  if (!["positive", "negative"].includes(direction) || !Number.isFinite(valence) || Math.abs(valence) < .18) return null;
  return (direction === "positive") !== (valence > 0);
}

export function summary(samples, direction) {
  const usable = samples.filter(sample => Number.isFinite(sample.valence) && Number.isFinite(sample.arousal));
  if (usable.length < 3) return { currentEmotion: null, valence: null, arousal: null, isIncongruent: null };
  const mean = average(usable.map(({ valence, arousal }) => ({ valence, arousal })));
  const counts = Object.fromEntries(Object.keys(labels).map(key => [key, 0]));
  for (const sample of usable) if (sample.emotion in counts) counts[sample.emotion]++;
  const leader = Object.keys(labels).reduce((best, key) => counts[key] > counts[best] ? key : best, "calm");
  return {
    currentEmotion: counts[leader] ? labels[leader] : null,
    valence: round(mean.valence), arousal: round(mean.arousal),
    isIncongruent: matchDirection(direction, mean.valence)
  };
}

export function demoEstimate(take, line, elapsed) {
  const valence = clamp((take === 1 ? [-.68, -.42, -.37] : [-.52, -.29, -.2])[line % 3] + Math.sin(elapsed * 2) * .05, -1, 1);
  const arousal = clamp((take === 1 ? [.56, .42, .22] : [.38, .29, .1])[line % 3] + Math.cos(elapsed * 3) * .04, -1, 1);
  const emotion = line === 2 && take === 2 ? "calm" : take === 1 ? "tension" : "sadness";
  const weights = Object.fromEntries(Object.keys(labels).map(key => [key, key === emotion ? .72 : .28 / (Object.keys(labels).length - 1)]));
  return { valence, arousal, emotion, scores: weights };
}
