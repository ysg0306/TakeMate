import { average, diagnosticFeatures, estimate, mouthCurve, smooth } from "./affect.js?v=profile-controls-2";
import { ExpressionProfile } from "./profile.js?v=profile-controls-2";

const PACKAGE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21";
const MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export class Vision {
  constructor(video, canvas, onFrame, onStatus, onProfile = () => {}) {
    this.video = video;
    this.canvas = canvas;
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.status = "off";
    this.sequence = 0;
    this.frame = 0;
    this.lastAnalysis = -Infinity;
    this.profile = new ExpressionProfile();
    this.onProfile = onProfile;
    this.registration = null;
    this.profileMessage = "";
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
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false });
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
      const detector = await (this.detectorPromise ??= this.loadDetector());
      if (sequence !== this.sequence) return;
      this.detector = detector;
      this.recalibrate();
      this.lastVideoTime = -1;
      this.frame = requestAnimationFrame(this.tick);
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.stop();
      const messages = {
        NotAllowedError: "카메라 접근 권한을 허용한 뒤 다시 시도해 주세요.",
        NotFoundError: "연결된 카메라를 찾지 못했어요.",
        NotReadableError: "다른 앱에서 카메라를 쓰고 있는지 확인해 주세요.",
        AbortError: "카메라 연결이 중단됐어요. 다시 시도해 주세요."
      };
      throw new Error(messages[error.name] ?? error.message);
    }
  }

  async loadDetector() {
    try {
      const { FaceLandmarker, FilesetResolver } = await import(PACKAGE + "/vision_bundle.mjs");
      const files = await FilesetResolver.forVisionTasks(PACKAGE + "/wasm");
      const options = { runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true };
      try {
        return await FaceLandmarker.createFromOptions(files, { ...options, baseOptions: { modelAssetPath: MODEL, delegate: "GPU" } });
      } catch {
        return await FaceLandmarker.createFromOptions(files, { ...options, baseOptions: { modelAssetPath: MODEL, delegate: "CPU" } });
      }
    } catch {
      this.detectorPromise = null;
      throw new Error("얼굴 분석 모델을 불러오지 못했어요. 연결 상태를 확인해 주세요.");
    }
  }

  recalibrate() {
    this.clearProfile();
    this.baseline = null;
    this.baselineFrames = [];
    this.recent = [];
    this.setStatus("calibrating");
    this.onFrame(null);
  }

  stop() {
    this.sequence++;
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.clearProfile();
    this.video.srcObject = null;
    this.canvas.getContext("2d").clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.onFrame(null);
    this.setStatus("off");
  }

  clearProfile() {
    this.profile.clear();
    this.registration = null;
    this.recent = [];
    this.profileMessage = "";
    this.onProfile();
  }

  register(label) {
    if (this.status !== "ready" || this.registration) return;
    this.registration = { label, start: performance.now(), samples: [] };
    this.profileMessage = "2초 뒤 측정을 시작해요. 등록할 표정을 준비해 주세요.";
    this.onProfile();
  }

  capture(blends, now) {
    const registration = this.registration;
    if (!registration) return;
    if (now - registration.start < 1800) return;
    registration.samples.push(blends);
    this.profileMessage = "같은 표정을 유지해 주세요. " + registration.samples.length + "/24";
    if (registration.samples.length >= 24) {
      try {
        this.profile.add(registration.label, registration.samples);
        this.profileMessage = this.profile.complete ? "등록 완료. 지금부터 내 표정과 비교해요." : "등록했어요. 다음 표정을 선택해 주세요.";
        this.recent = [];
      } catch (error) {
        this.profileMessage = error.message;
      }
      this.registration = null;
    }
    this.onProfile();
  }

  tick = now => {
    this.frame = requestAnimationFrame(this.tick);
    if (this.video.readyState < 2 || now - this.lastAnalysis < 92 || this.video.currentTime === this.lastVideoTime) return;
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
    this.draw(result.faceLandmarks[0]);
    const face = result.faceBlendshapes[0];
    if (!face?.categories.length) {
      if (this.registration) {
        this.registration = null;
        this.profileMessage = "얼굴을 놓쳐 등록을 중단했어요. 다시 시도해 주세요.";
        this.onProfile();
      }
      this.baselineFrames = [];
      this.recent = [];
      this.setStatus(this.baseline ? "missing" : "calibrating");
      this.onFrame(null);
      return;
    }
    const blends = Object.fromEntries(face.categories.map(item => [item.categoryName, item.score]));
    const curvature = mouthCurve(result.faceLandmarks[0], this.video.videoWidth / this.video.videoHeight);
    if (curvature !== null) blends.mouthCurve = curvature;
    if (!this.baseline) {
      this.baselineFrames.push(blends);
      if (this.baselineFrames.length < 30) {
        this.setStatus("calibrating", this.baselineFrames.length);
        return;
      }
      this.baseline = average(this.baselineFrames);
    }
    this.setStatus("ready", result.faceLandmarks[0].length);
    this.capture(blends, now);
    this.recent.push(this.profile.predict(blends) ?? estimate(blends, this.baseline));
    if (this.recent.length > 5) this.recent.shift();
    this.onFrame({ ...smooth(this.recent), personal: this.profile.complete, diagnostics: diagnosticFeatures(blends, this.baseline) });
  };

  draw(points) {
    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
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
