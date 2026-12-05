const MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent";
const directions = ["positive", "negative", "neutral", "uncertain"];

const directionSchema = { type: "STRING", enum: directions };
const schemaObject = properties => ({ type: "OBJECT", properties, required: Object.keys(properties) });
const string = { type: "STRING" };
const sceneSchema = schemaObject({
  title: string,
  lines: { type: "ARRAY", items: schemaObject({ text: string, direction: directionSchema }) }
});

export const coachRole = `당신은 ‘쓱 보고, 콕 짚어주는 연기 친구’의 연기 리허설 코치다.
연기 입문자가 이해하기 쉬운 한국어로 짧고 구체적으로 답한다.
연기 단계에서는 사용자가 지정한 장면 의도를 바탕으로 대사와 표정의 관계를 해석한다.
대사와 표정의 차이가 의도에 맞으면 그 표현을 살릴 방법을 제안한다. 의도와 어긋나면 다음 테이크에서 바꿔볼 행동 한 가지를 제안한다.
소감 단계에서 불일치가 감지되면 연습 중 어려웠던 부분을 부드럽게 묻는다. 사용자가 자신의 감정이나 경험을 설명하면 그 설명을 우선한다.
부담을 표현하면 격려형으로 짧은 준비 연습을 제안한다. 특정 표현을 다듬고 싶어 하면 코칭형으로 대사와 동작을 짚어준다.
측정값이 없거나 판단이 보류되면 대사, 장면 의도, 소감에 근거해 답한다.
표정 분석은 관찰된 움직임의 추정값이다. 실제 감정, 연기 실력, 정신건강 상태를 단정하지 않는다.
측정하지 않은 표정이나 동작을 관찰했다고 말하지 않는다.
표정 측정 범주는 기쁨·슬픔·놀람·분노·두려움·중립·혐오의 7종이다. 이외의 표정 범주를 측정 결과로 제시하지 않는다.
음성 분석이 제공되면 표정과 별개인 목소리의 V/A 추정값으로 해석한다. 음성 원본과 음성 인식 텍스트는 제공되지 않는다.
목소리의 높낮이, 특정 발음, 속도 등을 실제로 들었다고 말하지 않는다. 표정과 목소리를 임의로 평균하거나 감정 종류별 확률로 바꾸지 않는다.
음성 감정 4종 점수가 제공되면 한국어 감정 모델의 추정으로 참고한다. 음성 V/A는 별도의 보조 모델 결과이므로 감정 분류와 구분한다. 음성 분류에 없는 두려움·놀람 등을 관찰했다고 말하지 않는다.
음성이 없으면 표정과 대사만 참고한다. 표정·목소리의 방향이 다르더라도 장면 의도와 사용자 설명을 우선하며 실제 감정을 단정하지 않는다.`;

export function conversationTurns(messages) {
  const turns = [];
  for (const item of messages.slice(-12)) {
    if (!item.text?.trim()) continue;
    const role = item.kind === "user" ? "user" : "model";
    if (!turns.length && role === "model") continue;
    const text = item.text.slice(0, 2500);
    const previous = turns.at(-1);
    if (previous?.role === role) previous.parts.push({ text });
    else turns.push({ role, parts: [{ text }] });
  }
  return turns;
}

export function coachingPrompt(phase, analysis, voice = null) {
  return coachRole + "\n\n[현재 분석 상태]\n단계 = " + phase
    + "\n표정에서 추정한 대표 감정 = " + (analysis.currentEmotion ?? "측정 없음")
    + "\nValence = " + (analysis.valence ?? "측정 없음")
    + "\nArousal = " + (analysis.arousal ?? "측정 없음")
    + "\n표정과 텍스트의 불일치 여부 = " + (analysis.isIncongruent ?? "판단 보류")
    + "\n음성 분석 여부 = " + Boolean(voice?.available)
    + "\n음성 대표 감정 = " + (voice?.currentEmotion ?? "측정 없음 또는 판단 보류")
    + "\n음성 감정 4종 점수 = " + JSON.stringify(voice?.scores ?? null)
    + "\n음성 Valence = " + (voice?.valence ?? "측정 없음")
    + "\n음성 Arousal = " + (voice?.arousal ?? "측정 없음");
}

async function generate(key, instruction, userInput, schema, history = []) {
  if (!key) throw new Error("Gemini 설정에서 개인 API 키를 먼저 입력해 주세요.");
  const contents = history.slice();
  const current = { text: JSON.stringify(userInput) };
  const last = contents.at(-1);
  if (last?.role === "user") contents[contents.length - 1] = { role: "user", parts: [...last.parts, current] };
  else contents.push({ role: "user", parts: [current] });
  const body = {
    systemInstruction: { parts: [{ text: instruction }] },
    contents,
    generationConfig: { maxOutputTokens: 1600 }
  };
  if (schema) Object.assign(body.generationConfig, { responseMimeType: "application/json", responseSchema: schema });
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000)
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" ? "Gemini 응답 시간이 초과됐어요. 다시 시도해 주세요." : "Gemini에 연결하지 못했어요. 연결 상태를 확인해 주세요.");
  }
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const reason = errorBody.error?.details?.find(detail => typeof detail.reason === "string")?.reason;
    if ([401, 403].includes(response.status) || reason === "API_KEY_INVALID") throw new Error("Gemini 키 또는 API 사용 권한을 확인해 주세요.");
    if (response.status === 429) throw new Error("Gemini 사용 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.");
    throw new Error("Gemini 요청을 처리하지 못했어요. 다시 시도해 주세요.");
  }
  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini가 사용할 수 있는 응답을 보내지 않았어요. 내용을 바꿔 다시 시도해 주세요.");
  if (!schema) return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("응답 형식을 확인하지 못했어요. 다시 요청해 주세요.");
  }
}

export async function makeScene(key, situation, intent, original) {
  const output = await generate(key, "한국어 영상 연기 입문자의 15초짜리 1인 대본을 작성한다. 짧고 말하기 쉬운 대사를 3~4개 만든다. 각 대사 자체의 정서 방향을 분류한다. 등장인물이 숨기는 감정은 대사 자체의 방향으로 분류하지 않는다. 제공된 원본이 있으면 같은 상황의 다른 표현을 제안한다.", { situation, intent, original }, sceneSchema);
  if (typeof output.title !== "string" || !output.title.trim() || !Array.isArray(output.lines) || output.lines.length < 3 || output.lines.length > 4 || output.lines.some(line => typeof line.text !== "string" || !line.text.trim() || !directions.includes(line.direction))) {
    throw new Error("완성된 대본을 받지 못했어요. 다시 요청해 주세요.");
  }
  return { title: output.title.trim(), lines: output.lines.map(line => ({ text: line.text.trim(), direction: line.direction })), situation, intent };
}

export async function classify(key, reflection) {
  const output = await generate(key, "사용자가 말한 연습 소감의 정서 방향만 분류한다. 뜻이 모호하면 uncertain을 사용한다.", { reflection }, schemaObject({ direction: directionSchema }));
  return directions.includes(output.direction) ? output.direction : "uncertain";
}

export function coach(key, prompt, context, messages = []) {
  return generate(key, prompt + "\n최근 대화에서 사용자가 설명하거나 정정한 내용을 참고하고 같은 확인 질문의 반복을 줄인다.", context, undefined, conversationTurns(messages));
}

export async function makeWarmup(key, prompt, context, messages = []) {
  const schema = schemaObject({
    goal: string,
    lineNumber: { type: "INTEGER" },
    steps: { type: "ARRAY", items: string },
    durationSeconds: { type: "INTEGER" }
  });
  const instruction = prompt + `
[다음 테이크 준비 연습]
현재 요청은 대화에 대한 답장이 아니라, 방금 받은 피드백을 실행해 보는 준비 연습 생성이다.
최신 테이크의 피드백에서 바꿔볼 행동 한 가지를 골라 실제 대사 한 줄에 연결한다.
피드백이 없으면 장면 의도와 대사를 근거로 간단한 준비 연습을 제안하고 관찰 결과를 꾸며내지 않는다.
같은 대사를 평소대로 한 번 읽고 행동 하나만 바꾸어 한 번 더 읽는 등, 따라 할 수 있는 짧은 단계 2~3개를 작성한다.
한 연습에서는 말끝의 힘, 멈춤, 표정 유지 등 한 요소만 다룬다. 결과는 사용자가 장면 의도에 비추어 선택하도록 한다.
goal에는 연습할 목표만, lineNumber에는 제공된 대사의 번호, steps에는 구체적인 실행 단계, durationSeconds에는 10~30 사이의 정수 초를 넣는다.
'네, 맞아요', '좋아요' 같은 동의·인사, 피드백 전체 반복, 질문이나 '해볼까요?'로 끝내는 문장을 쓰지 않는다.
'무덤덤한 표정이 더 좋다', '이 표현이 정답이다' 같은 단정이나 실제 감정 개선 보장은 하지 않는다.
최근 대화는 사용자의 의도와 정정을 이해하는 참고 자료로만 사용한다.`;
  const output = await generate(key, instruction, context, schema, conversationTurns(messages));
  if (typeof output.goal !== "string" || !output.goal.trim()
      || !Number.isInteger(output.lineNumber) || output.lineNumber < 1 || output.lineNumber > context.lines.length
      || !Array.isArray(output.steps) || output.steps.length < 2 || output.steps.length > 3
      || output.steps.some(step => typeof step !== "string" || !step.trim())
      || !Number.isInteger(output.durationSeconds) || output.durationSeconds < 10 || output.durationSeconds > 30) {
    throw new Error("준비 연습의 형식을 확인하지 못했어요. 다시 눌러 주세요.");
  }
  return { goal: output.goal.trim(), lineNumber: output.lineNumber,
    steps: output.steps.map(step => step.trim()), durationSeconds: output.durationSeconds };
}

export function warmupText(practice, lines) {
  return "**연습 목표:** " + practice.goal
    + "\n**연습 방법:**\n대사 " + practice.lineNumber + ": “" + lines[practice.lineNumber - 1].text + "”\n"
    + practice.steps.map((step, index) => (index + 1) + ". " + step).join("\n")
    + "\n**소요 시간:** 약 " + practice.durationSeconds + "초";
}
