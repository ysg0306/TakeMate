import { labels, demoEstimate, round, summary } from "./affect.js?v=face-seven-1";
import { drawAffect, drawTimeline } from "./charts.js?v=voice-1";
import { Voice } from "./voice.js?v=short-voice-1";
import { toneLabel, voiceSummary, voiceLabels } from "./voice-math.js?v=korean-1";
import { Vision } from "./vision.js?v=face-seven-1";
import { classify, coach, coachingPrompt, makeScene } from "./gemini.js?v=face-seven-1";

const $ = id => document.getElementById(id);
const storageKey = "takemate.session.v1";
const analysisVersion = "emotieff-b0-va-1";
let analysisChanged = false;
const sampleScript = {
  title: "오디션이 끝난 뒤",
  situation: "오디션에서 떨어진 뒤 걱정하는 친구를 만난다.",
  intent: "속상하지만 괜찮은 척하기",
  lines: [
    { text: "나 진짜 괜찮아. 다음에 또 하면 되지.", direction: "positive" },
    { text: "응, 나도 그렇게 생각해.", direction: "neutral" },
    { text: "근데 오늘은 그냥 집에 먼저 갈게.", direction: "uncertain" }
  ]
};

const empty = () => ({ analysisVersion, script: null, takes: [], messages: [], events: [], sessionSamples: [], sessionVoiceSamples: [], phase: "대본 준비", prompt: "", match: null, feedbackFailed: false, feedbackTake: null });
function loadSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (saved?.script && saved.analysisVersion !== analysisVersion) {
      analysisChanged = true;
      return { ...empty(), script: saved.script };
    }
    return saved?.script && Array.isArray(saved.takes) && Array.isArray(saved.messages) && Array.isArray(saved.events) ? { ...empty(), ...saved } : empty();
  } catch { return empty(); }
}

let state = loadSession();
// Older sessions only generated feedback for take 1.
if (state.takes[0] && !state.takes[0].feedback) state.takes[0].feedback = state.messages.find(item => item.kind === "feedback")?.text;
let previousSession = null;
let demo = false, key = "", busy = false, activeTake = null, currentLine = 0;
let frame = null, reflectionSamples = null, lastPaint = 0, chartTime = -Infinity;
let frameUpdatedAt = 0;
let voiceFrame = null, voiceUpdatedAt = 0, advancing = false, reflectionVoiceSamples = null;
let startedAt = performance.now() - Math.max(state.events.at(-1)?.elapsed ?? 0, state.sessionSamples.at(-1)?.t ?? 0) * 1000;
let previousElapsed = 0;
const vision = new Vision($("camera-video"), $("landmarks"), updateFrame, renderCamera);
const voice = new Voice(updateVoice, renderVoiceStatus);

function currentVoice() {
  return performance.now() - voiceUpdatedAt < 5000 ? voiceFrame : null;
}

function renderVoiceStatus(status = voice.status, detail = voice.detail ?? "") {
  const names = { off: "선택 기능 · 음성 원본은 전송·저장하지 않아요.", loading: "마이크와 음성 모델 준비 중", listening: "마이크 입력 중", analyzing: "목소리 분석 중", failed: "음성 분석 중단" };
  $("voice-status").textContent = demo ? "예시 체험에서는 실제 마이크를 사용하지 않아요." : detail || names[status];
  $("mic-toggle").textContent = ["off", "failed"].includes(status) ? "마이크 켜기" : "마이크 끄기";
  $("mic-toggle").disabled = demo || advancing;
  $("voice-analyze").disabled = demo || advancing || busy || status !== "listening" || voice.paused;
  $("voice-mode").disabled = demo || !["off", "failed"].includes(status);
  renderControls();
}

function renderVoice() {
  const current = currentVoice();
  $("voice-tone").textContent = toneLabel(current);
  $("voice-valence").textContent = current ? current.valence.toFixed(2) : "—";
  $("voice-arousal").textContent = current ? current.arousal.toFixed(2) : "—";
  $("voice-scores").hidden = !current?.scores;
  for (const name of Object.keys(voiceLabels)) {
    const score = current?.scores?.[name];
    $("voice-score-" + name).textContent = score === undefined ? "—" : (score * 100).toFixed(1) + "%";
    $("voice-bar-" + name).value = score === undefined ? 0 : score * 100;
  }
}

function updateVoice(next) {
  voiceFrame = next;
  voiceUpdatedAt = performance.now();
  if (state.script && !demo) {
    const at = next?.at ?? performance.now();
    const point = { t: round((at - startedAt) / 1000), phase: state.phase, line: currentLine,
      valence: next?.valence ?? null, arousal: next?.arousal ?? null, duration: next?.duration ?? 0,
      scores: next?.scores ?? null, emotion: next?.emotion ?? null };
    state.sessionVoiceSamples.push(point);
    if (activeTake) (activeTake.voiceSamples ??= []).push({ ...point, t: round((at - activeTake.started) / 1000) });
    if (reflectionVoiceSamples) reflectionVoiceSamples.push(point);
  }
  renderVoice();
  renderSignals();
}

function persist() {
  if (demo) return;
  try { sessionStorage.setItem(storageKey, JSON.stringify(state)); }
  catch { message("브라우저 저장 공간을 사용할 수 없어요. 현재 페이지에서는 연습을 이어갈 수 있어요."); }
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function message(text = "", error = false) {
  $("global-status").textContent = text;
  $("global-status").hidden = !text;
  $("global-status").dataset.error = String(error);
}

function logEvent(label) {
  state.events.push({ label, take: state.takes.length, elapsed: round((performance.now() - startedAt) / 1000) });
}

function logChat(kind, speaker, text) {
  state.messages.push({ kind, speaker, text });
  state.messages = state.messages.slice(-30);
}

function applyScript(script) {
  state = { ...empty(), script };
  activeTake = null;
  reflectionSamples = null;
  reflectionVoiceSamples = null;
  voice.resetWindow();
  voiceFrame = null;
  currentLine = 0;
  startedAt = performance.now();
  $("line-select").value = "";
  $("tool-output").hidden = true;
  $("tool-output").replaceChildren();
  $("reflection").value = "";
  render();
  persist();
}

function restoreInputs() {
  $("situation").value = state.script?.situation ?? "";
  $("intent").value = state.script?.intent ?? "";
}

function renderScript() {
  const outlet = $("script");
  outlet.replaceChildren();
  if (!state.script) return;
  const script = state.script;
  const list = el("ol");
  script.lines.forEach((line, index) => {
    const row = el("li");
    if (activeTake && index === currentLine) {
      row.classList.add("active");
      row.setAttribute("aria-current", "step");
    }
    row.append(el("span", String(index + 1).padStart(2, "0")), el("div", line.text));
    list.append(row);
  });
  outlet.append(el("h3", script.title), el("p", script.intent), list);
}

function renderCamera(status = vision.status, count = vision.count) {
  const live = !demo && ["missing", "ready"].includes(status);
  $("camera-video").hidden = $("landmarks").hidden = !live;
  $("camera-placeholder").hidden = live;
  $("camera-live").hidden = !live && !demo;
  $("camera-live").textContent = demo ? "예시 표정 신호" : status === "ready" ? count + " 랜드마크" : status === "missing" ? "얼굴을 찾는 중" : "표정 모델 준비";
  $("camera-placeholder-title").textContent = demo ? "카메라 없이 연습 흐름 체험" : status === "loading" ? "카메라와 분석 모델을 준비 중" : "카메라가 꺼져 있어요";
  $("camera-placeholder-text").textContent = demo ? "예시 수치가 정서 지도와 타임라인에 표시돼요." : status === "loading" ? "카메라 권한을 허용해 주세요." : "카메라를 켜고 정면을 바라봐 주세요.";
  $("camera-toggle").textContent = live || status === "loading" ? "카메라 끄기" : "카메라 켜기";
  $("camera-toggle").disabled = demo || Boolean(activeTake);
  const messages = {
    off: "대기", loading: "표정 모델 다운로드·준비 중",
    ready: "EmotiEffNet-B0 분석 중", missing: "얼굴을 찾는 중", failed: "분석 중단"
  };
  $("camera-status").textContent = demo ? "예시 모드" : messages[status];
  if (status === "failed") message("얼굴 분석이 중단됐어요. 카메라를 다시 켜 주세요.", true);
  renderControls();
}

function renderControls() {
  $("voice-analyze").disabled = demo || advancing || busy || voice.status !== "listening" || voice.paused;
  const canRecord = demo || vision.status === "ready" || ["listening", "analyzing"].includes(voice.status);
  const takeCount = state.takes.length;
  $("take-start").hidden = Boolean(activeTake);
  $("take-start").disabled = busy || advancing || !state.script || !canRecord;
  $("take-start").textContent = "테이크 " + (takeCount + 1) + " 시작";
  $("take-next").hidden = $("take-end").hidden = !activeTake;
  $("repeat-open").hidden = !state.script;
  $("repeat-open").disabled = busy || advancing;
  $("take-next").disabled = !state.script || currentLine >= state.script.lines.length - 1;
  if (advancing) $("take-next").disabled = true;
  $("take-end").disabled = advancing;
  $("generate").disabled = busy || Boolean(activeTake);
  $("situation").disabled = $("intent").disabled = busy || Boolean(activeTake);
  $("reflection").disabled = $("reflection-send").disabled = !takeCount || busy || Boolean(activeTake);
  $("warmup").disabled = !takeCount || busy || Boolean(activeTake);
  $("variation").disabled = !takeCount || busy || Boolean(activeTake);
  $("feedback-retry").hidden = !state.feedbackFailed;
  $("feedback-retry").disabled = busy || Boolean(activeTake);
  $("demo-start").disabled = busy || demo || Boolean(activeTake);
  $("demo-exit").disabled = busy || advancing;
  $("reset-open").disabled = busy || advancing;
  $("settings-open").disabled = busy;
  $("mode-badge").replaceChildren(el("i"), document.createTextNode(demo ? "예시 체험" : key ? "Gemini 키 적용됨" : "연습 준비"));
}

function renderStep() {
  const current = !state.script ? "script" : state.takes.length > 1 || (state.takes.length && activeTake) ? "compare"
    : state.takes.length ? "coach" : "take";
  for (const step of ["script", "take", "coach", "compare"]) {
    const node = $("step-" + step);
    node.classList.toggle("active", step === current);
    if (step === current) node.setAttribute("aria-current", "step");
    else node.removeAttribute("aria-current");
  }
}

function renderSignals() {
  const signed = value => (value >= 0 ? "+" : "") + value.toFixed(2);
  const measured = frame && Number.isFinite(frame.valence) && Number.isFinite(frame.arousal);
  $("valence").textContent = measured ? signed(frame.valence) : "—";
  $("arousal").textContent = measured ? signed(frame.arousal) : "—";
  $("signal-name").textContent = frame?.uncertain ? "혼합 · " + frame.candidates.map(name => labels[name]).join(" / ") : frame ? (demo ? "예시 " : "") + labels[frame.emotion] : "측정 대기";
  $("score-method").textContent = frame?.uncertain
    ? "후보가 비슷해요. 분류 점수는 그대로 표시하며 대표 표정은 보류해요."
    : demo ? "미리 준비된 예시 수치예요." : "표정 7종 표시 · 원래 분류 점수 유지 · 실제 감정과 다를 수 있어요.";
  const audible = currentVoice();
  $("affect-chart").setAttribute("aria-label", (measured ? "표정 Valence " + signed(frame.valence) + ", Arousal " + signed(frame.arousal) : "표정 측정 대기") + (audible ? ". 목소리 Valence " + signed(audible.valence) + ", Arousal " + signed(audible.arousal) : ". 목소리 측정 대기"));
  for (const name of Object.keys(labels)) {
    const score = frame ? (frame.scores[name] ?? 0) * 100 : null;
    $("signal-" + name).value = score ?? 0;
    $("signal-" + name).setAttribute("aria-valuetext", score === null ? frame?.uncertain ? "판단 보류" : "측정 대기" : score.toFixed(1) + "%");
    $("score-" + name).textContent = score === null ? "—" : score < .1 ? "<0.1" : score.toFixed(1);
  }
  drawAffect($("affect-chart"), measured ? frame : null, currentVoice());
}

function renderCoach() {
  const area = $("chat");
  area.replaceChildren();
  for (const item of state.messages) {
    const bubble = el("article", undefined, "bubble " + (item.kind === "user" ? "user" : ""));
    bubble.append(el("small", item.speaker), el("div", item.text));
    area.append(bubble);
  }
  if (!area.childElementCount) area.append(el("p", state.takes.length ? "피드백을 기다리고 있어요." : "첫 테이크를 마치면 이곳에 피드백이 표시돼요.", "empty"));
  area.scrollTop = area.scrollHeight;
  $("prompt-preview").textContent = state.prompt || "피드백 요청 후 표시됩니다.";
  const match = $("match");
  match.dataset.kind = state.match?.kind ?? "idle";
  match.querySelector("strong").textContent = state.match?.label ?? "테이크 대기";
}

function renderTimeline(full = false) {
  const takes = activeTake ? [...state.takes, activeTake] : state.takes;
  const source = $("timeline-source").value;
  $("timeline-empty").textContent = source === "voice" ? "마이크를 켜고 말하면 목소리의 정서 변화가 기록돼요. 예시 모드에는 음성 수치가 없어요." : "대본을 준비하고 카메라를 켜면 세션 변화가 기록돼요.";
  $("session-timeline").setAttribute("aria-label", (source === "voice" ? "목소리" : "표정") + " 세션 V/A 타임라인");
  const sessionPoints = source === "voice" ? state.sessionVoiceSamples : state.sessionSamples;
  $("timeline-empty").hidden = source === "voice" ? sessionPoints.some(point => Number.isFinite(point.valence)) : Boolean(takes.length || sessionPoints.length);
  $("session-chart-wrap").hidden = !sessionPoints.length;
  if (sessionPoints.length) {
    drawTimeline($("session-timeline"), { samples: sessionPoints, segments: [], maxGap: source === "voice" ? 5 : 2 }, "", state.events);
  }
  $("timeline-charts").hidden = !takes.length;
  const charts = $("timeline-charts");
  if (full || charts.children.length !== takes.length) {
    charts.replaceChildren(...takes.map((take, index) => {
      const card = el("article", undefined, "take-card");
      card.id = "chart-wrap-" + (index + 1);
      card.append(el("h3", "테이크 " + (index + 1) + (take === activeTake ? " · 진행 중" : "")));
      const canvas = el("canvas");
      canvas.id = "timeline-" + (index + 1);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "테이크 " + (index + 1) + " V/A 타임라인");
      card.append(canvas);
      const feedback = el("p", take.feedback ?? (take.feedbackFailed ? "피드백을 받지 못했어요. 다시 요청할 수 있어요." : take === activeTake ? "연기가 끝나면 피드백을 요청해요." : "피드백 대기 중"), "take-feedback");
      card.append(feedback);
      if (take.feedbackFailed) {
        const retry = el("button", "테이크 " + (index + 1) + " 피드백 재시도", "button outline compact");
        retry.type = "button";
        retry.disabled = busy || Boolean(activeTake) || advancing;
        retry.onclick = () => requestFeedback(index);
        card.append(retry);
      }
      return card;
    }));
  }
  const select = $("line-select");
  select.disabled = !takes.length;
  if (full) {
    const value = select.value;
    select.replaceChildren(new Option("모든 대사", ""));
    state.script?.lines.forEach((_, index) => select.append(new Option("대사 " + (index + 1), String(index))));
    select.value = select.querySelector('option[value="' + value + '"]') ? value : "";
    $("events").replaceChildren(...state.events.map(event => el("li", event.elapsed.toFixed(1) + "초 · " + event.label)));
  }
  for (let i = 0; i < takes.length; i++) {
    const take = takes[i];
    drawTimeline($("timeline-" + (i + 1)), source === "voice" ? { ...take, samples: take.voiceSamples ?? [], maxGap: 5 } : take, select.value);
  }
}

function render() {
  $("demo-note").hidden = !demo;
  renderControls();
  renderStep();
  renderScript();
  renderCamera();
  renderCoach();
  renderSignals();
  renderVoice();
  renderVoiceStatus();
  renderTimeline(true);
}

function sample(time) {
  const current = demo || performance.now() - frameUpdatedAt < 1500 ? frame : null;
  return { t: round(time), line: currentLine, valence: Number.isFinite(current?.valence) ? round(current.valence) : null, arousal: Number.isFinite(current?.arousal) ? round(current.arousal) : null, emotion: current?.emotion ?? null };
}

function updateFrame(next) {
  if (demo) return;
  frame = next;
  frameUpdatedAt = performance.now();
  if (reflectionSamples && reflectionSamples.length < 600) reflectionSamples.push(sample(0));
  if (!frame || performance.now() - lastPaint > 95) {
    lastPaint = performance.now();
    renderSignals();
  }
}

function seconds() { return round((performance.now() - activeTake.started) / 1000); }

function tick() {
  if (!state.script) return;
  const elapsed = round((performance.now() - startedAt) / 1000);
  if (demo) {
    frame = demoEstimate(Math.min(state.takes.length + 1, 2), currentLine, activeTake ? seconds() : elapsed);
    renderSignals();
  }
  if (elapsed - (state.sessionSamples.at(-1)?.t ?? -Infinity) >= 1) {
    state.sessionSamples.push({ ...sample(elapsed), phase: state.phase });
    if (Math.floor(elapsed) % 5 === 0) persist();
  }
  if (activeTake && !advancing) {
    const time = seconds();
    activeTake.samples.push(sample(time));
    if (time >= 180) {
      finishTake();
      message("3분에 도달해 현재 테이크를 마쳤어요.");
    }
  }
  if (performance.now() - chartTime >= 300) {
    chartTime = performance.now();
    renderTimeline();
    renderVoice();
    if (voiceFrame && !currentVoice()) renderSignals();
  }
}
setInterval(tick, 180);

function closeSegment() {
  const segment = activeTake.segments.at(-1);
  // A brief click-through in the example still shows a measurable example for each line.
  if (demo) {
    const points = activeTake.samples.filter(item => item.line === currentLine);
    if (points.length < 3) {
      const now = seconds();
      for (let i = points.length; i < 3; i++) {
        frame = demoEstimate(state.takes.length + 1, currentLine, now + i * .04);
        activeTake.samples.push(sample(now));
      }
    }
  }
  segment.end = seconds();
  return segment.end;
}

async function finishTake() {
  if (!activeTake || advancing) return;
  advancing = true;
  renderControls();
  renderVoiceStatus();
  await voice.flush();
  closeSegment();
  const take = activeTake;
  delete take.started;
  take.duration = take.segments.at(-1).end;
  activeTake = null;
  voice.resetWindow();
  advancing = false;
  state.takes.push(take);
  state.phase = "피드백·소감";
  logEvent("테이크 " + state.takes.length + " 완료");
  render();
  persist();
  await requestFeedback(state.takes.length - 1);
}

function selectAlignment(segments) {
  const firstMismatch = segments.find(row => row.isIncongruent === true);
  const agreement = segments.find(row => row.isIncongruent === false);
  const measured = segments.find(row => row.valence !== null);
  const row = firstMismatch ?? agreement ?? measured ?? segments[0];
  state.match = firstMismatch ? { kind: "mismatch", label: "대사 " + firstMismatch.number + " · 불일치 관찰" }
    : agreement ? { kind: "aligned", label: "정서 방향 일치" } : { kind: "unknown", label: "판단 보류" };
  return row;
}

function demoFeedback(number) {
  if (number === 1) return "대사 1의 ‘나 진짜 괜찮아’와 가라앉은 표정 사이의 차이가 ‘괜찮은 척하기’라는 의도에 어울려요. 다음에는 ‘근데’ 앞에서 잠깐 멈췄다가 마지막 대사를 말해 보세요.";
  const actions = ["마지막 대사 직전에 한 박자 쉬어 보세요.", "첫 문장은 친구를 안심시키듯 가볍게 읽어 보세요.", "마지막 단어의 힘을 조금 빼 보세요."];
  return "테이크 " + number + " 예시 피드백이에요. 이전 테이크와 같은 대사를 비교하면서 한 가지씩 연습해 볼게요. " + actions[(number - 2) % actions.length];
}

function takeSegments(take) {
  return take.segments.map(segment => {
    const line = state.script.lines[segment.line];
    return { number: segment.line + 1, text: line.text, ...summary(take.samples.filter(item => item.line === segment.line), line.direction), voice: voiceSummary((take.voiceSamples ?? []).filter(item => item.line === segment.line)) };
  });
}

async function requestFeedback(index = state.feedbackTake ?? state.takes.length - 1) {
  if (busy || activeTake || advancing || !state.takes[index]) return;
  state.feedbackTake = index;
  const take = state.takes[index];
  if (!demo && !ensureKey()) {
    state.feedbackFailed = take.feedbackFailed = true;
    render();
    persist();
    return;
  }
  state.phase = "AI 피드백";
  await run("테이크 " + (index + 1) + "을 살펴보고 있어요.", async () => {
    const segments = takeSegments(take);
    const previous = state.takes[index - 1];
    const focus = selectAlignment(segments);
    const prompt = coachingPrompt("연기", focus, focus.voice) + "\n테이크 " + (index + 1) + "의 피드백을 작성한다. 이전 테이크가 제공되면 같은 대사의 변화와 이전 제안을 참고한다. 좋아졌다고 단정하지 말고 다음 시도에서 바꿔볼 행동 한 가지만 제안한다.";
    state.prompt = prompt + "\n\n[대사별 분석 요약]\n" + JSON.stringify(segments, null, 2);
    const response = demo ? demoFeedback(index + 1) : await coach(key, prompt, {
      takeNumber: index + 1, intent: state.script.intent, segments,
      previousTake: previous ? { takeNumber: index, segments: takeSegments(previous), feedback: previous.feedback ?? null } : null
    }, state.messages);
    state.feedbackFailed = take.feedbackFailed = false;
    take.feedback = response;
    logChat("feedback", (demo ? "예시 코치" : "연기 코치") + " · 테이크 " + (index + 1), response);
    logEvent("테이크 " + (index + 1) + " AI 피드백 확인");
  }, () => { state.feedbackFailed = take.feedbackFailed = true; });
}

function ensureKey() {
  if (key || demo) return true;
  message("Gemini 설정에서 개인 API 키를 입력해 주세요.", true);
  openSettings();
  return false;
}

async function run(status, operation, onError) {
  if (busy) return;
  busy = true;
  renderControls();
  message(status);
  try {
    await operation();
    message();
  } catch (error) {
    onError?.();
    message(error.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.", true);
  } finally {
    busy = false;
    render();
    persist();
  }
}

function openSettings() {
  if (!$("settings").open) {
    $("api-key").value = "";
    $("api-key").placeholder = key ? "새 키 입력 또는 비워서 제거" : "API 키 입력";
    $("settings").showModal();
  }
}

$("settings-open").onclick = openSettings;
$("settings-close").onclick = () => $("settings").close();
$("settings").addEventListener("close", () => { $("api-key").value = ""; });
$("settings-form").onsubmit = event => {
  event.preventDefault();
  key = $("api-key").value.trim();
  $("api-key").value = "";
  $("settings").close();
  message(key ? "API 키를 현재 페이지에 적용했어요." : "현재 페이지에서 API 키를 제거했어요.");
  renderControls();
};

$("scene-form").onsubmit = event => {
  event.preventDefault();
  const situation = $("situation").value.trim(), intent = $("intent").value.trim();
  if (!situation || !intent || !ensureKey()) return;
  run("대본을 만들고 있어요.", async () => {
    const script = demo ? { ...sampleScript, situation, intent } : await makeScene(key, situation, intent);
    applyScript(script);
  });
};

$("camera-toggle").onclick = async () => {
  if (vision.status === "failed") vision.stop();
  if (vision.status !== "off") {
    vision.stop();
    return;
  }
  message();
  try { await vision.start(); }
  catch (error) { message(error.message, true); }
};
$("mic-toggle").onclick = async () => {
  if (demo || advancing) return;
  if (voice.status === "failed") voice.stop();
  if (voice.status !== "off") { voice.stop(); return; }
  try { await voice.start($("voice-mode").value); }
  catch (error) { message(error.message, true); }
};
$("voice-analyze").onclick = async () => {
  if (demo || advancing || busy || voice.status !== "listening" || voice.paused) return;
  $("voice-analyze").disabled = true;
  if (!voice.length) message("약 1초 이상 한 문장을 말한 뒤 눌러 주세요.");
  else await voice.flush();
  renderVoiceStatus();
};
$("take-start").onclick = () => {
  if (!state.script || activeTake || advancing || busy || (!demo && vision.status !== "ready" && !["listening", "analyzing"].includes(voice.status))) return;
  voice.resetWindow();
  activeTake = { started: performance.now(), samples: [], voiceSamples: [], segments: [{ line: 0, start: 0, end: null }] };
  voiceFrame = null;
  state.phase = "테이크 " + (state.takes.length + 1);
  logEvent(state.phase + " 시작");
  reflectionSamples = null;
  reflectionVoiceSamples = null;
  currentLine = 0;
  chartTime = -Infinity;
  message("대사를 마치면 다음 대사 버튼을 눌러 주세요.");
  render();
  tick();
};
$("take-next").onclick = async () => {
  if (!activeTake || advancing || currentLine >= state.script.lines.length - 1) return;
  advancing = true;
  renderControls();
  renderVoiceStatus();
  await voice.flush();
  const end = closeSegment();
  activeTake.segments.push({ line: ++currentLine, start: end, end: null });
  voice.resetWindow();
  voiceFrame = null;
  advancing = false;
  renderScript();
  renderControls();
  renderVoiceStatus();
  renderVoice();
  renderSignals();
};
$("take-end").onclick = finishTake;
$("feedback-retry").onclick = () => requestFeedback();

$("reflection").addEventListener("focus", () => { reflectionSamples ??= []; reflectionVoiceSamples ??= []; });
$("reflection").addEventListener("input", () => { reflectionSamples ??= []; reflectionVoiceSamples ??= []; });
$("chat-form").onsubmit = event => {
  event.preventDefault();
  const text = $("reflection").value.trim();
  if (!text || !state.takes.length || busy || !ensureKey()) return;
  const measurements = reflectionSamples ? [...reflectionSamples] : [];
  state.phase = "소감 대화";
  run("소감을 읽고 있어요.", async () => {
    await voice.flush();
    const direction = demo ? "positive" : await classify(key, text);
    const simulated = Array.from({ length: 5 }, () => demoEstimate(1, 0, .4));
    const analysis = summary(demo ? simulated : measurements, direction);
    const voiceAnalysis = voiceSummary(reflectionVoiceSamples ?? []);
    const prompt = coachingPrompt("소감", analysis, voiceAnalysis);
    const result = demo ? "연습하면서 특히 어렵게 느껴진 대사가 있었나요? 다시 시작하기 부담스럽다면 첫 문장만 천천히 한 번 읽어 보세요."
      : await coach(key, prompt, { reflection: text, intent: state.script.intent, voice: voiceAnalysis, previousFeedback: state.messages.findLast(item => item.kind === "feedback")?.text }, state.messages);
    const kind = analysis.isIncongruent === true ? "mismatch" : analysis.isIncongruent === false ? "aligned" : "unknown";
    state.match = { kind, label: kind === "mismatch" ? "소감·표정 불일치 관찰" : kind === "aligned" ? "소감·표정 방향 일치" : "소감·표정 판단 보류" };
    state.prompt = prompt;
    logChat("user", "내 소감", text);
    logChat("reply", demo ? "예시 코치" : "연기 코치", result);
    logEvent("소감 피드백");
    $("reflection").value = "";
    reflectionSamples = null;
    reflectionVoiceSamples = null;
  });
};

$("warmup").onclick = () => {
  if (!ensureKey()) return;
  state.phase = "준비 연습";
  run("짧은 연습을 골라 보고 있어요.", async () => {
    const prompt = coachingPrompt("연기", summary(state.takes.at(-1).samples, "uncertain"), voiceSummary(state.takes.at(-1).voiceSamples ?? []));
    state.prompt = prompt;
    const reply = demo ? "어깨에 힘을 가볍게 빼고 첫 문장을 한 번만 천천히 읽어 보세요. 바로 다음 줄로 넘어가지 않고 한 박자 쉬어 보세요."
      : await coach(key, prompt + "\n준비 연습 행동 한 가지를 두 문장 이내로 답하세요.", {
        intent: state.script.intent, lines: state.script.lines,
        reflection: state.messages.findLast(item => item.kind === "user")?.text,
        feedback: state.messages.findLast(item => item.kind === "feedback")?.text,
        voice: voiceSummary(state.takes.at(-1).voiceSamples ?? [])
      }, state.messages);
    $("tool-output").replaceChildren(el("p", reply));
    $("tool-output").hidden = false;
    logChat("tool", "짧은 연습 추천", reply);
    logEvent("짧은 연습 추천");
  });
};

$("variation").onclick = () => {
  if (!ensureKey()) return;
  state.phase = "대사 변형";
  run("같은 상황의 다른 표현을 만들고 있어요.", async () => {
    const source = state.script;
    const script = demo ? { ...source, title: "다른 말로 건네기", lines: [
      { text: "오늘은 괜찮아. 다시 준비하면 되지.", direction: "positive" },
      { text: "챙겨줘서 고마워.", direction: "positive" },
      { text: "나 조금 있다 연락할게.", direction: "neutral" }
    ] } : await makeScene(key, source.situation, source.intent, source.lines);
    const use = el("button", "이 대본으로 새 연습", "button outline compact");
    use.type = "button";
    use.onclick = () => {
      if (activeTake || busy) return;
      applyScript(script);
      restoreInputs();
      $("scene-title").scrollIntoView({ block: "nearest" });
    };
    $("tool-output").replaceChildren(el("strong", script.title), ...script.lines.map(line => el("p", line.text)), use);
    $("tool-output").hidden = false;
    logEvent("변형 대사 생성");
  });
};

$("demo-start").onclick = () => {
  if (busy || activeTake || demo) return;
  vision.stop();
  voice.stop();
  previousSession = state;
  previousElapsed = (performance.now() - startedAt) / 1000;
  demo = true;
  applyScript(sampleScript);
  restoreInputs();
  frame = demoEstimate(1, 0, 0);
  renderSignals();
  message("장면 대본에서 연기 시작을 눌러 보세요.");
};

$("demo-exit").onclick = () => {
  if (busy || advancing) return;
  demo = false;
  state = previousSession ?? empty();
  previousSession = null;
  activeTake = null;
  currentLine = 0;
  frame = null;
  startedAt = performance.now() - previousElapsed * 1000;
  $("tool-output").hidden = true;
  $("tool-output").replaceChildren();
  $("reflection").value = "";
  reflectionSamples = null;
  reflectionVoiceSamples = null;
  restoreInputs();
  message();
  render();
};

$("reset-open").onclick = () => { if (!busy) $("reset-dialog").showModal(); };
$("reset-cancel").onclick = () => $("reset-dialog").close();
$("repeat-open").onclick = () => {
  if (!busy && !advancing && state.script) $("repeat-dialog").showModal();
};
$("repeat-cancel").onclick = () => $("repeat-dialog").close();
$("repeat-confirm").onclick = () => {
  if (busy || advancing || !state.script) return;
  $("repeat-dialog").close();
  applyScript(state.script);
  restoreInputs();
  message("같은 대본으로 새 연습을 준비했어요.");
};
$("reset-confirm").onclick = () => {
  if (busy || advancing) return;
  $("reset-dialog").close();
  demo = false;
  previousSession = null;
  vision.stop();
  voice.stop();
  frame = null;
  try { sessionStorage.removeItem(storageKey); } catch { /* current page state is still cleared */ }
  applyScript(null);
  restoreInputs();
  message("세션 기록을 삭제하고 카메라와 마이크를 껐어요.");
};

$("line-select").onchange = () => renderTimeline();
$("timeline-source").onchange = () => renderTimeline();
$("voice-mode").onchange = () => {
  $("voice-mode-note").textContent = $("voice-mode").value === "korean" ? "한국어 모델은 첫 실행 시 약 357MB를 내려받아요. 느리면 경량 모드를 선택해 주세요." : "약 71KB의 경량 모델로 V/A만 추정해요. 감정 4종 점수는 제공하지 않아요.";
};
window.addEventListener("resize", () => { renderSignals(); renderTimeline(); });
window.addEventListener("pagehide", () => { persist(); vision.stop(); voice.stop(); });

for (const [name, label] of Object.entries(voiceLabels)) {
  const item = el("div", undefined, "signal");
  const title = el("label", label);
  title.htmlFor = "voice-bar-" + name;
  const score = el("span", "—");
  score.id = "voice-score-" + name;
  title.append(score);
  const bar = el("progress");
  bar.id = "voice-bar-" + name;
  bar.max = 100;
  bar.value = 0;
  item.append(title, bar);
  $("voice-scores").append(item);
}

for (const [name, label] of Object.entries(labels)) {
  const ticker = el("span", "—");
  ticker.id = "score-" + name;
  const bar = el("progress");
  bar.id = "signal-" + name;
  bar.max = 100;
  bar.value = 0;
  const description = el("label", label);
  description.htmlFor = bar.id;
  description.append(ticker);
  const item = el("div", undefined, "signal");
  item.append(description, bar);
  $("signals").append(item);
}

restoreInputs();
render();
if (analysisChanged) message("표정 모델이 변경됐어요. 기존 대본으로 첫 테이크부터 다시 연습해 주세요.");
