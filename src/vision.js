import { smooth } from "./affect.js?v=face-seven-1";
import { FaceEmotion, faceBounds } from "./emotion.js?v=face-seven-1";

const PACKAGE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
const MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export class Vision {
  constructor(video, canvas, onFrame, onStatus) {
    this.video = video;
    this.canvas = canvas;
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.status = "off";
    this.sequence = 0;
    this.faceVersion = 0;
    this.frame = 0;
    this.lastAnalysis = -Infinity;
    this.lastEmotion = -Infinity;
    this.inferencePending = false;
    this.recent = [];
  }

  setStatus(status, count = 0) {
    if (status === this.status && count === this.count) return;
    this.status = status;
    this.count = count;
    this.onStatus(status, count);
  }

  async start() {
    if (this.status !== "off") return;
    const sequence = ++this.sequence;
    this.setStatus("loading");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("카메라를 사용할 수 있는 HTTPS 환경에서 열어 주세요.");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false
      });
      if (sequence !== this.sequence) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (sequence === this.sequence) this.stop();
      }, { once: true });
      this.video.srcObject = stream;
      await this.video.play();
      if (sequence !== this.sequence) return;
      const models = await (this.modelsPromise ??= this.loadModels());
      if (sequence !== this.sequence) return;
      this.detector = models.detector;
      this.classifier = models.classifier;
      this.lastVideoTime = -1;
      this.recent = [];
      this.setStatus("missing");
      this.frame = requestAnimationFrame(this.tick);
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.stop();
      const messages = {
        NotAllowedError: "카메라 접근 권한을 허용한 뒤 다시 시도해 주세요.",
        NotFoundError: "연결된 카메라를 찾지 못했어요.",
        NotReadableError: "다른 앱에서 카메라를 쓰고 있는지 확인해 주세요."
      };
      throw new Error(messages[error.name] ?? error.message);
    }
  }

  async loadModels() {
    let detector;
    try {
      const { FaceLandmarker, FilesetResolver } = await import(PACKAGE + "/vision_bundle.mjs");
      const files = await FilesetResolver.forVisionTasks(PACKAGE + "/wasm");
      const options = { runningMode: "VIDEO", numFaces: 1 };
      try {
        detector = await FaceLandmarker.createFromOptions(files, { ...options, baseOptions: { modelAssetPath: MODEL, delegate: "GPU" } });
      } catch {
        detector = await FaceLandmarker.createFromOptions(files, { ...options, baseOptions: { modelAssetPath: MODEL, delegate: "CPU" } });
      }
      const classifier = new FaceEmotion();
      await classifier.load();
      return { detector, classifier };
    } catch {
      detector?.close();
      this.modelsPromise = null;
      throw new Error("표정 분석 모델을 불러오지 못했어요. 첫 실행에는 약 16MB 모델 다운로드가 필요해요. 연결 상태를 확인하고 다시 시도해 주세요.");
    }
  }

  stop() {
    this.sequence++;
    this.faceVersion++;
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.recent = [];
    this.canvas.getContext("2d").clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.onFrame(null);
    this.setStatus("off");
  }

  tick = now => {
    this.frame = requestAnimationFrame(this.tick);
    if (this.video.readyState < 2 || now - this.lastAnalysis < 100 || this.video.currentTime === this.lastVideoTime) return;
    this.lastAnalysis = now;
    this.lastVideoTime = this.video.currentTime;
    let result;
    try {
      result = this.detector.detectForVideo(this.video, now);
    } catch {
      this.stop();
      this.setStatus("failed");
      return;
    }
    const points = result.faceLandmarks[0];
    this.draw(points);
    const bounds = faceBounds(points, this.video.videoWidth, this.video.videoHeight);
    if (!bounds) {
      this.faceVersion++;
      this.recent = [];
      this.setStatus("missing");
      this.onFrame(null);
      return;
    }
    this.setStatus("ready", points.length);
    if (this.inferencePending || now - this.lastEmotion < 280) return;
    this.lastEmotion = now;
    this.inferencePending = true;
    const sequence = this.sequence, faceVersion = this.faceVersion;
    this.classifier.predict(this.video, bounds).then(prediction => {
      if (sequence !== this.sequence || faceVersion !== this.faceVersion) return;
      this.recent.push(prediction);
      if (this.recent.length > 3) this.recent.shift();
      this.onFrame(smooth(this.recent));
    }).catch(() => {
      if (sequence !== this.sequence) return;
      this.stop();
      this.setStatus("failed");
    }).finally(() => { this.inferencePending = false; });
  };

  draw(points) {
    const w = this.video.videoWidth, h = this.video.videoHeight;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const ctx = this.canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    if (!points) return;
    ctx.fillStyle = "#a4ffe7bb";
    const dot = Math.max(1.2, w / 470);
    for (const { x, y } of points) ctx.fillRect(x * w - dot / 2, y * h - dot / 2, dot, dot);
  }
}
