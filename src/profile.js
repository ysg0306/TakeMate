import { average, clamp, labels } from "./affect.js?v=profile-controls-2";

const anchors = {
  joy: [.7, .4], sadness: [-.65, -.3], surprise: [.05, .75],
  anger: [-.7, .7], tension: [-.4, .55], calm: [.15, -.45]
};

// Pair left/right coefficients and omit gaze and blinking, which vary with reading.
function expressionVector(blends) {
  const grouped = {};
  for (const [key, value] of Object.entries(blends)) {
    if (!Number.isFinite(value) || key === "_neutral" || key.startsWith("eyeLook") || key.startsWith("eyeBlink")) continue;
    const name = key.replace(/Left$|Right$/, "");
    (grouped[name] ??= []).push(key === "mouthCurve" ? value * 4 : value);
  }
  return Object.fromEntries(Object.entries(grouped).map(([name, values]) =>
    [name, values.reduce((sum, value) => sum + value, 0) / values.length]));
}

function distance(a, b, keys, scales) {
  return Math.sqrt(keys.reduce((sum, key) => sum + ((a[key] - b[key]) / scales[key]) ** 2, 0) / keys.length);
}

export class ExpressionProfile {
  constructor() { this.clear(); }

  clear() { this.templates = {}; }

  get complete() { return Object.keys(labels).every(key => this.templates[key]); }

  add(label, samples) {
    if (!(label in labels) || samples.length < 20) throw new Error("얼굴을 정면으로 유지하고 다시 등록해 주세요.");
    const vectors = samples.map(expressionVector);
    const keys = Object.keys(vectors[0]);
    if (!keys.length || vectors.some(row => keys.some(key => !Number.isFinite(row[key])))) {
      throw new Error("표정 측정이 일정하지 않아요. 다시 등록해 주세요.");
    }
    const center = average(vectors);
    const variance = vectors.reduce((sum, row) =>
      sum + keys.reduce((total, key) => total + (row[key] - center[key]) ** 2, 0) / keys.length, 0) / vectors.length;
    if (Math.sqrt(variance) > .09) throw new Error("등록 중 표정이 많이 바뀌었어요. 같은 표정을 유지해 주세요.");
    for (const [other, template] of Object.entries(this.templates)) {
      if (label === other) continue;
      const shared = keys.filter(key => Number.isFinite(template[key]));
      if (!shared.length) throw new Error("분석 특징이 바뀌었어요. 개인 표정을 초기화한 뒤 다시 등록해 주세요.");
      const scales = Object.fromEntries(shared.map(key => [key, 1]));
      if (distance(center, template, shared, scales) < .025) {
        throw new Error(labels[other] + " 표정과 너무 비슷하게 측정됐어요. 차이가 드러나게 다시 등록해 주세요.");
      }
    }
    this.templates[label] = center;
  }

  predict(blends) {
    if (!this.complete) return null;
    const current = expressionVector(blends);
    const keys = Object.keys(this.templates.calm).filter(key =>
      Number.isFinite(current[key]) && Object.values(this.templates).every(row => Number.isFinite(row[key])));
    if (keys.length < 5) return this.unknown();
    const scales = Object.fromEntries(keys.map(key => {
      const values = Object.values(this.templates).map(row => row[key]);
      return [key, Math.max(.08, Math.max(...values) - Math.min(...values))];
    }));
    const matches = Object.entries(this.templates).map(([label, row]) =>
      ({ label, distance: distance(current, row, keys, scales) })).sort((a, b) => a.distance - b.distance);
    const [first, second] = matches;
    if (first.distance > .65 || second.distance - first.distance < .08) return this.unknown();
    const scores = Object.fromEntries(matches.map(item => [item.label, Math.exp(-8 * item.distance ** 2)]));
    const total = Object.values(scores).reduce((sum, value) => sum + value, 0);
    const coordinate = index => clamp(Object.entries(scores).reduce((sum, [label, weight]) =>
      sum + anchors[label][index] * weight, 0) / total, -1, 1);
    return { scores, valence: coordinate(0), arousal: coordinate(1), personal: true };
  }

  unknown() {
    return { scores: Object.fromEntries(Object.keys(labels).map(key => [key, 0])), valence: null, arousal: null, uncertain: true, personal: true };
  }
}
