export const VOICE_RATE = 16000;
export const voiceLabels = { joy: "기쁨", sadness: "슬픔", anger: "분노", calm: "중립" };

export function koreanOutput(logits) {
  if (logits.length !== 4 || !Array.from(logits).every(Number.isFinite)) throw new Error("한국어 음성 모델 출력 형식이 올바르지 않아요.");
  const names = Object.keys(voiceLabels);
  const peak = Math.max(...logits);
  const weights = Array.from(logits, value => Math.exp(value - peak));
  const sum = weights.reduce((a, b) => a + b, 0);
  const scores = Object.fromEntries(names.map((key, i) => [key, weights[i] / sum]));
  const ranked = names.sort((a, b) => scores[b] - scores[a]);
  const uncertain = scores[ranked[0]] < .5 || scores[ranked[0]] - scores[ranked[1]] < .15;
  return { scores, emotion: uncertain ? null : ranked[0], uncertain };
}

// Weighted box integration low-passes while reducing 44.1/48 kHz to 16 kHz.
export function resamplePCM(input, sourceRate, targetRate = VOICE_RATE) {
  if (!Number.isFinite(sourceRate) || sourceRate < targetRate) throw new Error("지원하지 않는 마이크 샘플레이트예요.");
  if (sourceRate === targetRate) return Float32Array.from(input);
  const ratio = sourceRate / targetRate;
  const result = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < result.length; i++) {
    const from = i * ratio, to = (i + 1) * ratio;
    let total = 0;
    for (let j = Math.floor(from); j < Math.ceil(to); j++) {
      total += input[j] * (Math.min(to, j + 1) - Math.max(from, j));
    }
    result[i] = total / ratio;
  }
  return result;
}

export function audioQuality(pcm, rate = VOICE_RATE) {
  const frame = Math.round(rate * .02);
  let energy = 0, active = 0, clipped = 0;
  for (let offset = 0; offset + frame <= pcm.length; offset += frame) {
    let power = 0;
    for (let i = offset; i < offset + frame; i++) {
      if (!Number.isFinite(pcm[i])) return { usable: false, reason: "입력 오류", rms: 0 };
      power += pcm[i] * pcm[i];
      if (Math.abs(pcm[i]) >= .99) clipped++;
    }
    energy += power;
    if (Math.sqrt(power / frame) >= .008) active += .02;
  }
  const rms = Math.sqrt(energy / Math.max(1, pcm.length));
  const reason = pcm.length < rate ? "1초 이상 말해 주세요" : active < .4 ? "소리가 작거나 짧아요" : clipped / pcm.length > .2 ? "마이크 입력이 너무 커요" : null;
  return { usable: !reason, reason, rms, activeSeconds: active };
}

export function voiceOutput(output) {
  if (output.length !== 3 || !Array.from(output).every(Number.isFinite)) throw new Error("음성 모델 출력 형식이 올바르지 않아요.");
  const unit = value => Math.max(0, Math.min(1, value));
  return { arousal: unit(output[0]) * 2 - 1, dominance: unit(output[1]), valence: unit(output[2]) * 2 - 1 };
}

export function voiceSummary(samples = []) {
  const usable = samples.filter(row => Number.isFinite(row.valence) && Number.isFinite(row.arousal));
  if (!usable.length) return { available: false, windows: 0, valence: null, arousal: null };
  const weight = row => Number.isFinite(row.duration) && row.duration > 0 ? row.duration : 1;
  const duration = usable.reduce((sum, row) => sum + weight(row), 0);
  const classified = usable.filter(row => row.scores && Object.keys(voiceLabels).every(key => Number.isFinite(row.scores[key])));
  const classDuration = classified.reduce((sum, row) => sum + weight(row), 0);
  const scores = classified.length ? Object.fromEntries(Object.keys(voiceLabels).map(key => [key, Number((classified.reduce((sum, row) => sum + row.scores[key] * weight(row), 0) / classDuration).toFixed(4))])) : null;
  const ranked = scores ? Object.keys(scores).sort((a, b) => scores[b] - scores[a]) : [];
  const currentEmotion = scores && scores[ranked[0]] >= .5 && scores[ranked[0]] - scores[ranked[1]] >= .15 ? voiceLabels[ranked[0]] : null;
  return { available: true, windows: usable.length, currentEmotion, scores,
    classificationModel: scores ? "Korean SER XLSR int8" : null, coordinatesModel: "Wav2Small2.0",
    valence: Number((usable.reduce((sum, row) => sum + row.valence * weight(row), 0) / duration).toFixed(3)),
    arousal: Number((usable.reduce((sum, row) => sum + row.arousal * weight(row), 0) / duration).toFixed(3)) };
}

export function toneLabel(frame) {
  if (!frame) return "측정 대기";
  if (frame.scores) return frame.emotion ? voiceLabels[frame.emotion] : "혼합 · 대표 감정 보류";
  const v = frame.valence > .18 ? "긍정 방향" : frame.valence < -.18 ? "부정 방향" : "중간 방향";
  const a = frame.arousal > .18 ? "높은 각성" : frame.arousal < -.18 ? "낮은 각성" : "중간 각성";
  return v + " · " + a;
}
