import { audioQuality, resamplePCM, VOICE_RATE } from "./voice-math.js?v=korean-1";

export class Voice {
  constructor(onFrame, onStatus) {
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.status = "off";
    this.sequence = 0;
    this.nextId = 0;
    this.pending = new Map();
    this.resetWindow();
  }

  setStatus(status, detail = "") {
    this.status = status;
    this.detail = detail;
    this.onStatus(status, detail);
  }

  request(type, pcm, mode) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("음성 분석 시간이 초과됐어요. 마이크를 다시 켜 주세요."));
      }, type === "load" ? 240000 : 45000);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ id, type, pcm, mode }, pcm ? [pcm.buffer] : []);
    });
  }

  async start(mode = "korean") {
    if (this.status !== "off") return;
    const sequence = ++this.sequence;
    this.setStatus("loading");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioWorkletNode || !globalThis.AudioContext) throw new Error("마이크 분석을 지원하는 HTTPS 브라우저에서 열어 주세요.");
      try { this.context = new AudioContext({ sampleRate: VOICE_RATE }); }
      catch { this.context = new AudioContext(); }
      await this.context.resume();
      if (sequence !== this.sequence) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false }, video: false });
      if (sequence !== this.sequence) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      stream.getAudioTracks()[0]?.addEventListener("ended", () => { if (sequence === this.sequence) this.stop(); }, { once: true });
      this.worker = new Worker(new URL("./voice-worker.js?v=korean-1", import.meta.url), { type: "module" });
      this.worker.onmessage = ({ data }) => {
        if (data.progress !== undefined) {
          if (sequence === this.sequence) this.setStatus("loading", data.preparing ? "한국어 모델을 메모리에 준비 중" : "한국어 모델 다운로드·확인 " + data.progress + "%");
          return;
        }
        const pending = this.pending.get(data.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(data.id);
        if (data.error) pending.reject(new Error(data.error));
        else pending.resolve(data.result);
      };
      this.worker.onerror = () => {
        if (sequence !== this.sequence) return;
        this.stop();
        this.setStatus("failed", "음성 모델을 불러오지 못했어요. 마이크를 다시 켜 주세요.");
      };
      await this.request("load", undefined, mode);
      if (sequence !== this.sequence) return;
      await this.context.audioWorklet.addModule(new URL("./audio-capture.worklet.js", import.meta.url));
      if (sequence !== this.sequence) return;
      this.source = this.context.createMediaStreamSource(stream);
      this.node = new AudioWorkletNode(this.context, "takemate-capture");
      this.node.port.onmessage = ({ data }) => { if (sequence === this.sequence) this.capture(data); };
      this.source.connect(this.node);
      this.node.connect(this.context.destination);
      await this.context.resume();
      if (sequence !== this.sequence) return;
      this.setStatus("listening", "1~3초 정도 말해 주세요");
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.stop();
      const messages = { NotAllowedError: "마이크 권한이 거부됐어요. 표정만으로도 연습할 수 있어요.", NotFoundError: "연결된 마이크를 찾지 못했어요.", NotReadableError: "다른 앱의 마이크 사용 여부를 확인해 주세요." };
      throw new Error(messages[error.name] ?? "음성 모델을 준비하지 못했어요. " + error.message);
    }
  }

  resetWindow() {
    this.revision = (this.revision ?? 0) + 1;
    this.chunks = [];
    this.length = 0;
    this.silenceSeconds = 0;
    this.soundSeconds = 0;
  }

  capture(chunk) {
    if (this.paused) return;
    const duration = chunk.length / this.context.sampleRate;
    const rms = Math.sqrt(chunk.reduce((sum, value) => sum + value * value, 0) / chunk.length);
    const sounding = rms >= .008;
    if (!this.length && !sounding) return;
    this.silenceSeconds = sounding ? 0 : this.silenceSeconds + duration;
    if (sounding) this.soundSeconds += duration;
    this.chunks.push(chunk);
    this.length += chunk.length;
    const ended = this.length >= this.context.sampleRate && this.soundSeconds >= .4 && this.silenceSeconds >= .35;
    if (ended || this.length >= this.context.sampleRate * 3) this.analyze();
  }

  async analyze() {
    if (!this.length) return;
    if (this.inFlight) { this.chunks = []; this.length = 0; this.silenceSeconds = this.soundSeconds = 0; return; }
    const joined = new Float32Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) { joined.set(chunk, offset); offset += chunk.length; }
    this.chunks = [];
    this.length = 0;
    this.silenceSeconds = this.soundSeconds = 0;
    const pcm = resamplePCM(joined, this.context.sampleRate);
    const quality = audioQuality(pcm);
    const revision = this.revision, sequence = this.sequence;
    const duration = pcm.length / VOICE_RATE;
    const at = performance.now();
    if (!quality.usable) {
      this.onFrame(null);
      this.setStatus("listening", quality.reason);
      return;
    }
    this.setStatus("analyzing", "목소리를 분석하고 있어요");
    const task = this.request("predict", pcm);
    this.inFlight = task;
    try {
      const result = await task;
      if (sequence !== this.sequence || revision !== this.revision) return;
      this.onFrame({ ...result, duration, rms: quality.rms, at });
      this.setStatus("listening", "새 음성 구간 분석 완료 · 처리 " + ((result.inferenceMs ?? 0) / 1000).toFixed(1) + "초");
    } catch (error) {
      if (sequence === this.sequence) { this.stop(); this.setStatus("failed", error.message); }
    } finally {
      if (this.inFlight === task) {
        this.inFlight = null;
        if (sequence === this.sequence && revision !== this.revision) this.setStatus("listening", "새 연습의 음성을 기다리고 있어요");
      }
    }
  }

  async flush() {
    this.paused = true;
    try {
      if (this.inFlight) await this.inFlight.catch(() => {});
      if (this.context && this.length) await this.analyze();
    } finally { this.paused = false; }
  }

  stop() {
    this.sequence++;
    this.resetWindow();
    this.node?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach(track => track.stop());
    this.context?.close().catch(() => {});
    this.stream = this.context = this.node = this.source = null;
    this.worker?.terminate();
    this.worker = null;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error("마이크 분석을 종료했어요.")); }
    this.pending.clear();
    this.inFlight = null;
    this.onFrame(null);
    this.setStatus("off");
  }
}
