import { labels, demoEstimate, round, summary } from "./affect.js?v=profile-controls-2";
import { drawAffect, drawTimeline } from "./charts.js";
import { Vision } from "./vision.js?v=profile-controls-2";
import { classify, coach, coachingPrompt, makeScene } from "./gemini.js";

const $ = id => document.getElementById(id);
const storageKey = "takemate.session.v1";
const diagnosticNames = {
  smileLeft: "왼쪽 미소", smileRight: "오른쪽 미소",
  frown: "입꼬리 하강", innerBrowUp: "안쪽 눈썹", outerBrowUp: "바깥 눈썹",
  mouthCurve: "입꼬리 좌표", browDown: "눈썹 찌푸림",
  eyeSquint: "눈 주변 긴장", press: "입술 누르기"
};
const diagnosticCells = new Map();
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

const empty = () => ({ script: null, takes: [], messages: [], events: [], prompt: "", match: null, feedbackFailed: false });
function loadSession() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    return saved?.script && Array.isArray(saved.takes) && Array.isArray(saved.messages) && Array.isArray(saved.events) ? { ...empty(), ...saved } : empty();
  } catch { return empty(); }
}

let state = loadSession();
let previousSession = null;
let demo = false, key = "", busy = false, activeTake = null, currentLine = 0;
let frame = null, reflectionSamples = null, lastPaint = 0, chartTime = -Infinity;
let startedAt = performance.now() - (state.events.at(-1)?.elapsed ?? 0) * 1000;
let previousStartedAt = 0;
const vision = new Vision($("camera-video"), $("landmarks"), updateFrame, renderCamera, renderCalibration);

function renderCalibration() {
  const count = Object.keys(vision.profile.templates).length;
  $("profile-count").textContent = count + "/6";
  const registered = Object.keys(vision.profile.templates).map(name => labels[name]).join(", ");
  let guidance = vision.profileMessage || (count ? "등록한 표정 · " + registered : "표정을 선택하고 이 표정 등록을 눌러 주세요.");
  if (demo) guidance = "예시 나가기를 누르면 실제 표정을 등록할 수 있어요.";
  else if (activeTake) guidance = "현재 연기를 종료하면 표정을 등록할 수 있어요.";
  else if (busy) guidance = "AI 요청이 끝나면 표정을 등록할 수 있어요.";
  else if (vision.status === "off" || vision.status === "failed") guidance = "아래 버튼으로 카메라를 켜고 등록을 준비해 주세요.";
  else if (vision.status === "loading") guidance = "카메라와 모델을 준비하고 있어요.";
  else if (vision.status === "calibrating") guidance = "기준 표정 측정 중이에요. 입과 눈썹에 힘을 빼고 정면을 봐 주세요.";
  else if (vision.status === "missing") guidance = "얼굴을 찾는 중이에요. 카메라 정면으로 돌아오면 등록할 수 있어요.";
  $("profile-status").textContent = guidance;
  $("profile-label").disabled = Boolean(vision.registration) || Boolean(activeTake) || busy || demo;
  $("profile-record").disabled = ["loading", "calibrating", "missing"].includes(vision.status)
    || Boolean(vision.registration) || Boolean(activeTake) || busy || demo;
  $("profile-record").textContent = ["off", "failed"].includes(vision.status) ? "카메라 켜고 등록 준비"
    : vision.registration ? "표정 측정 중" : "이 표정 등록";
  $("profile-clear").disabled = !count && !vision.registration || Boolean(activeTake) || busy || demo;
  $("recalibrate").disabled = !["ready", "missing", "calibrating"].includes(vision.status) || Boolean(activeTake) || Boolean(vision.registration);
  $("take-start").disabled = Boolean(vision.registration) || busy || !state.script
    || Boolean(activeTake) || state.takes.length >= 2 || (!demo && vision.status !== "ready");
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
  state.events.push({ label, take: state.takes.length, elapsed: Math.round((performance.now() - startedAt) / 1000) });
  state.events = state.events.slice(-25);
}

function logChat(kind, speaker, text) {
  state.messages.push({ kind, speaker, text });
  state.messages = state.messages.slice(-30);
}

function applyScript(script) {
  state = { ...empty(), script };
  activeTake = null;
  reflectionSamples = null;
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
  const live = !demo && ["calibrating", "missing", "ready"].includes(status);
  $("camera-video").hidden = $("landmarks").hidden = !live;
  $("camera-placeholder").hidden = live;
  $("camera-live").hidden = !live && !demo;
  $("camera-live").textContent = demo ? "예시 표정 신호" : status === "ready" ? count + " 랜드마크" : status === "missing" ? "얼굴을 찾는 중" : "기준 표정 측정";
  $("camera-placeholder-title").textContent = demo ? "카메라 없이 연습 흐름 체험" : status === "loading" ? "카메라와 분석 모델을 준비 중" : "카메라가 꺼져 있어요";
  $("camera-placeholder-text").textContent = demo ? "예시 수치가 정서 지도와 타임라인에 표시돼요." : status === "loading" ? "카메라 권한을 허용해 주세요." : "카메라를 켜고 정면을 바라봐 주세요.";
  $("camera-toggle").textContent = live || status === "loading" ? "카메라 끄기" : "카메라 켜기";
  $("camera-toggle").disabled = demo || Boolean(activeTake);
  $("recalibrate").disabled = !live || Boolean(activeTake);
  const messages = {
    off: "대기", loading: "연결 중", calibrating: "입과 눈썹에 힘을 빼고 정면을 보세요 " + (count ?? 0) + "/30",
    ready: "기준 측정 완료", missing: "얼굴을 찾는 중", failed: "분석 중단"
  };
  $("camera-status").textContent = demo ? "예시 모드" : messages[status];
  if (status === "failed") message("얼굴 분석이 중단됐어요. 카메라를 다시 켜 주세요.", true);
  renderControls();
}

function renderControls() {
  const canRecord = demo || vision.status === "ready";
  const takeCount = state.takes.length;
  $("take-start").hidden = Boolean(activeTake);
  $("take-start").disabled = busy || !state.script || !canRecord || takeCount >= 2;
  $("take-start").textContent = takeCount ? "같은 대본으로 다시 연기" : "연기 시작";
  $("take-next").hidden = $("take-end").hidden = !activeTake;
  $("take-next").disabled = !state.script || currentLine >= state.script.lines.length - 1;
  $("generate").disabled = busy || Boolean(activeTake);
  $("situation").disabled = $("intent").disabled = busy || Boolean(activeTake);
  $("reflection").disabled = $("reflection-send").disabled = !takeCount || busy || Boolean(activeTake);
  $("warmup").disabled = !takeCount || busy || Boolean(activeTake);
  $("variation").disabled = !takeCount || busy || Boolean(activeTake);
  $("feedback-retry").hidden = !state.feedbackFailed;
  $("feedback-retry").disabled = busy || Boolean(activeTake);
  $("demo-start").disabled = busy || demo || Boolean(activeTake);
  $("demo-exit").disabled = busy;
  $("reset-open").disabled = busy;
  $("settings-open").disabled = busy;
  $("mode-badge").replaceChildren(el("i"), document.createTextNode(demo ? "예시 체험" : key ? "Gemini 키 적용됨" : "연습 준비"));
  renderCalibration();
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
  const diagnostics = frame?.diagnostics;
  $("expression-debug-status").textContent = demo ? "예시 모드입니다. 실제 얼굴 측정은 예시 나가기를 누른 뒤 카메라를 켜 주세요."
    : diagnostics ? "입꼬리 좌표의 차이값은 +가 하강, −가 상승이에요."
    : "카메라를 켜고 기준 표정을 측정해 주세요.";
  for (const [name, cells] of diagnosticCells) {
    const value = diagnostics?.[name];
    const valid = Number.isFinite(value?.current) && Number.isFinite(value?.reference);
    const values = valid ? [value.current, value.reference, value.current - value.reference] : [];
    cells.forEach((cell, index) => { cell.textContent = valid ? values[index].toFixed(3) : "—"; });
  }
  const signed = value => (value >= 0 ? "+" : "") + value.toFixed(2);
  const measured = frame && Number.isFinite(frame.valence) && Number.isFinite(frame.arousal);
  $("valence").textContent = measured ? signed(frame.valence) : "—";
  $("arousal").textContent = measured ? signed(frame.arousal) : "—";
  $("signal-name").textContent = frame?.uncertain ? "판단 보류" : frame ? (demo ? "예시 " : "") + labels[frame.emotion] : "측정 대기";
  $("score-method").textContent = frame?.uncertain
    ? "등록한 표정과 차이가 크거나 후보가 비슷해 판단을 보류했어요. 같은 각도에서 표정을 잠깐 유지해 주세요."
    : frame?.personal ? "등록 표정과의 유사도 · 감정 확률과 다를 수 있어요." : "공통 규칙 추정 점수 · 감정 확률과 다를 수 있어요.";
  $("affect-chart").setAttribute("aria-label", measured ? "정서 지도. Valence " + signed(frame.valence) + ", Arousal " + signed(frame.arousal) : "측정 대기 중인 2차원 정서 지도");
  for (const name of Object.keys(labels)) {
    const score = frame && !frame.uncertain ? Math.round((frame.scores[name] ?? 0) * 100) : null;
    $("signal-" + name).value = score ?? 0;
    $("signal-" + name).setAttribute("aria-valuetext", score === null ? frame?.uncertain ? "판단 보류" : "측정 대기" : String(score));
    $("score-" + name).textContent = score === null ? "—" : String(score);
  }
  drawAffect($("affect-chart"), measured ? frame : null);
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
  $("timeline-empty").hidden = Boolean(takes.length);
  $("timeline-charts").hidden = !takes.length;
  $("chart-wrap-2").hidden = takes.length < 2;
  const select = $("line-select");
  select.disabled = !takes.length;
  if (full) {
    const value = select.value;
    select.replaceChildren(new Option("모든 대사", ""));
    state.script?.lines.forEach((_, index) => select.append(new Option("대사 " + (index + 1), String(index))));
    select.value = select.querySelector('option[value="' + value + '"]') ? value : "";
    $("events").replaceChildren(...state.events.map(event => el("li", event.elapsed + "초 · " + event.label)));
  }
  for (let i = 0; i < takes.length; i++) drawTimeline($("timeline-" + (i + 1)), takes[i], select.value);
}

function render() {
  $("demo-note").hidden = !demo;
  renderControls();
  renderStep();
  renderScript();
  renderCamera();
  renderCoach();
  renderSignals();
  renderTimeline(true);
}

function sample(time) {
  return { t: round(time), line: currentLine, valence: Number.isFinite(frame?.valence) ? round(frame.valence) : null, arousal: Number.isFinite(frame?.arousal) ? round(frame.arousal) : null, emotion: frame?.emotion ?? null };
}

function updateFrame(next) {
  if (demo) return;
  frame = next;
  if (reflectionSamples && reflectionSamples.length < 600) reflectionSamples.push(sample(0));
  if (!frame || performance.now() - lastPaint > 95) {
    lastPaint = performance.now();
    renderSignals();
  }
}

function seconds() { return round((performance.now() - activeTake.started) / 1000); }

function tick() {
  if (!activeTake) return;
  const time = seconds();
  if (demo) {
    frame = demoEstimate(state.takes.length + 1, currentLine, time);
    renderSignals();
  }
  activeTake.samples.push(sample(time));
  if (time - chartTime >= .18) {
    chartTime = time;
    renderTimeline();
  }
  if (time >= 180) {
    finishTake();
    message("3분에 도달해 현재 테이크를 마쳤어요.");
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

function finishTake() {
  if (!activeTake) return;
  closeSegment();
  const take = activeTake;
  delete take.started;
  take.duration = take.segments.at(-1).end;
  activeTake = null;
  state.takes.push(take);
  logEvent("테이크 " + state.takes.length + " 완료");
  render();
  persist();
  if (state.takes.length === 1) requestFeedback();
  else message("두 테이크가 준비됐어요. 타임라인에서 같은 대사를 골라 비교해 보세요.");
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

function demoFeedback() {
  return "대사 1의 ‘나 진짜 괜찮아’와 가라앉은 표정 사이의 차이가 ‘괜찮은 척하기’라는 의도에 어울려요. 다음에는 ‘근데’ 앞에서 잠깐 멈췄다가 마지막 대사를 말해 보세요.";
}

async function requestFeedback() {
  if (busy || !state.takes.length) return;
  if (!demo && !ensureKey()) {
    state.feedbackFailed = true;
    render();
    persist();
    return;
  }
  await run("첫 테이크를 살펴보고 있어요.", async () => {
    const take = state.takes[0];
    const segments = take.segments.map(segment => {
      const line = state.script.lines[segment.line];
      return { number: segment.line + 1, text: line.text, ...summary(take.samples.filter(item => item.line === segment.line), line.direction) };
    });
    const focus = selectAlignment(segments);
    const prompt = coachingPrompt("연기", focus);
    state.prompt = prompt + "\n\n[대사별 분석 요약]\n" + JSON.stringify(segments, null, 2);
    const response = demo ? demoFeedback() : await coach(key, prompt, { intent: state.script.intent, segments });
    state.feedbackFailed = false;
    logChat("feedback", demo ? "예시 코치" : "연기 코치", response);
    logEvent("AI 피드백 확인");
  }, () => { state.feedbackFailed = true; });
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
$("recalibrate").onclick = () => vision.recalibrate();
$("profile-record").onclick = async () => {
  if (busy || activeTake || demo || vision.registration) return;
  if (vision.status === "failed") vision.stop();
  if (vision.status === "off") {
    try { await vision.start(); }
    catch (error) { message(error.message, true); }
    return;
  }
  vision.register($("profile-label").value);
};
$("profile-clear").onclick = () => { vision.clearProfile(); renderControls(); };

$("take-start").onclick = () => {
  if (!state.script || activeTake || state.takes.length >= 2 || busy || vision.registration || (!demo && vision.status !== "ready")) return;
  activeTake = { started: performance.now(), samples: [], segments: [{ line: 0, start: 0, end: null }] };
  reflectionSamples = null;
  currentLine = 0;
  chartTime = -Infinity;
  message("대사를 마치면 다음 대사 버튼을 눌러 주세요.");
  render();
  tick();
};
$("take-next").onclick = () => {
  if (!activeTake || currentLine >= state.script.lines.length - 1) return;
  const end = closeSegment();
  activeTake.segments.push({ line: ++currentLine, start: end, end: null });
  renderScript();
  renderControls();
};
$("take-end").onclick = finishTake;
$("feedback-retry").onclick = requestFeedback;

$("reflection").addEventListener("focus", () => { reflectionSamples ??= []; });
$("reflection").addEventListener("input", () => { reflectionSamples ??= []; });
$("chat-form").onsubmit = event => {
  event.preventDefault();
  const text = $("reflection").value.trim();
  if (!text || !state.takes.length || busy || !ensureKey()) return;
  const measurements = reflectionSamples ? [...reflectionSamples] : [];
  run("소감을 읽고 있어요.", async () => {
    const direction = demo ? "positive" : await classify(key, text);
    const simulated = Array.from({ length: 5 }, () => demoEstimate(1, 0, .4));
    const analysis = summary(demo ? simulated : measurements, direction);
    const prompt = coachingPrompt("소감", analysis);
    const result = demo ? "연습하면서 특히 어렵게 느껴진 대사가 있었나요? 다시 시작하기 부담스럽다면 첫 문장만 천천히 한 번 읽어 보세요."
      : await coach(key, prompt, { reflection: text, intent: state.script.intent, previousFeedback: state.messages.findLast(item => item.kind === "feedback")?.text });
    const kind = analysis.isIncongruent === true ? "mismatch" : analysis.isIncongruent === false ? "aligned" : "unknown";
    state.match = { kind, label: kind === "mismatch" ? "소감·표정 불일치 관찰" : kind === "aligned" ? "소감·표정 방향 일치" : "소감·표정 판단 보류" };
    state.prompt = prompt;
    logChat("user", "내 소감", text);
    logChat("reply", demo ? "예시 코치" : "연기 코치", result);
    logEvent("소감 피드백");
    $("reflection").value = "";
    reflectionSamples = null;
  });
};

$("warmup").onclick = () => {
  if (!ensureKey()) return;
  run("짧은 연습을 골라 보고 있어요.", async () => {
    const prompt = coachingPrompt("연기", summary(state.takes.at(-1).samples, "uncertain"));
    state.prompt = prompt;
    const reply = demo ? "어깨에 힘을 가볍게 빼고 첫 문장을 한 번만 천천히 읽어 보세요. 바로 다음 줄로 넘어가지 않고 한 박자 쉬어 보세요."
      : await coach(key, prompt + "\n준비 연습 행동 한 가지를 두 문장 이내로 답하세요.", {
        intent: state.script.intent, lines: state.script.lines,
        reflection: state.messages.findLast(item => item.kind === "user")?.text,
        feedback: state.messages.findLast(item => item.kind === "feedback")?.text
      });
    $("tool-output").replaceChildren(el("p", reply));
    $("tool-output").hidden = false;
    logChat("tool", "짧은 연습 추천", reply);
    logEvent("짧은 연습 추천");
  });
};

$("variation").onclick = () => {
  if (!ensureKey()) return;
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
  previousSession = state;
  previousStartedAt = startedAt;
  demo = true;
  applyScript(sampleScript);
  restoreInputs();
  frame = demoEstimate(1, 0, 0);
  renderSignals();
  message("장면 대본에서 연기 시작을 눌러 보세요.");
};

$("demo-exit").onclick = () => {
  if (busy) return;
  demo = false;
  state = previousSession ?? empty();
  previousSession = null;
  activeTake = null;
  currentLine = 0;
  frame = null;
  startedAt = previousStartedAt;
  $("tool-output").hidden = true;
  $("tool-output").replaceChildren();
  $("reflection").value = "";
  reflectionSamples = null;
  restoreInputs();
  message();
  render();
};

$("reset-open").onclick = () => { if (!busy) $("reset-dialog").showModal(); };
$("reset-cancel").onclick = () => $("reset-dialog").close();
$("reset-confirm").onclick = () => {
  if (busy) return;
  $("reset-dialog").close();
  demo = false;
  previousSession = null;
  vision.stop();
  frame = null;
  try { sessionStorage.removeItem(storageKey); } catch { /* current page state is still cleared */ }
  applyScript(null);
  restoreInputs();
  message("세션 기록을 삭제하고 카메라를 껐어요.");
};

$("line-select").onchange = () => renderTimeline();
window.addEventListener("resize", () => { renderSignals(); renderTimeline(); });
window.addEventListener("pagehide", () => vision.stop());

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

for (const [name, label] of Object.entries(diagnosticNames)) {
  const row = el("tr");
  const heading = el("th", label);
  heading.scope = "row";
  const cells = Array.from({ length: 3 }, () => el("td", "—"));
  row.append(heading, ...cells);
  $("expression-debug").querySelector("tbody").append(row);
  diagnosticCells.set(name, cells);
}

restoreInputs();
render();
