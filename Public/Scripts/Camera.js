import { SourceToDataUrl } from "./Media.js";

export class Camera {
  constructor({ video, onState }) {
    this.video = video;
    this.onState = onState;
    this.stream = null;
    this.facing = "environment";
    this.deviceCount = 0;
    this.token = 0;
  }

  static Supported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;
  }

  async Start() {
    const token = ++this.token;
    this.StopTracks();
    this.onState({ state: "starting" });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: this.facing }, width: { ideal: 1920 }, height: { ideal: 1440 } }
      });
      if (token !== this.token) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play().catch(() => {});
      const settings = stream.getVideoTracks()[0].getSettings();
      const mirrored = settings.facingMode ? settings.facingMode === "user" : this.facing === "user";
      this.video.classList.toggle("mirrored", mirrored);
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        this.deviceCount = devices.filter(d => d.kind === "videoinput").length;
      } catch {
        this.deviceCount = 1;
      }
      this.onState({ state: "live", canFlip: this.deviceCount > 1 });
    } catch (err) {
      if (token !== this.token) return;
      const denied = err && (err.name === "NotAllowedError" || err.name === "SecurityError");
      const missing = err && (err.name === "NotFoundError" || err.name === "OverconstrainedError");
      this.onState({
        state: "error",
        message: denied ? "Camera permission was denied." : missing ? "No camera was found on this device." : "The camera could not be started."
      });
    }
  }

  async Flip() {
    this.facing = this.facing === "environment" ? "user" : "environment";
    await this.Start();
  }

  Capture() {
    const video = this.video;
    if (!this.stream || !video.videoWidth) return null;
    const mirrored = video.classList.contains("mirrored");
    if (!mirrored) return SourceToDataUrl(video, video.videoWidth, video.videoHeight);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    context.translate(canvas.width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0);
    const url = SourceToDataUrl(canvas, canvas.width, canvas.height);
    canvas.width = canvas.height = 0;
    return url;
  }

  StopTracks() {
    if (this.stream) this.stream.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  Stop() {
    this.token++;
    this.StopTracks();
  }
}
