/**
 * Cliente HLS para câmeras RTSP (ex: Yoosee) via servidor bridge.
 * Usa hls.js (global window.Hls) carregado no index.html.
 */
export class HLSStreamClient {
  constructor({
    videoElement,
    camera,
    onStatusChange,
    onStatsUpdate,
    reconnectDelayMs = 3000,
  }) {
    this.videoElement = videoElement;
    this.camera = camera;
    this.hlsUrl = camera.hlsUrl;
    this.onStatusChange = onStatusChange ?? (() => {});
    this.onStatsUpdate = onStatsUpdate ?? (() => {});
    this.reconnectDelayMs = reconnectDelayMs;

    this.hls = null;
    this.reconnectTimeout = null;
    this.statsInterval = null;
    this.isDestroyed = false;
    this.isPaused = false;
    this.status = 'offline';
  }

  connect() {
    if (this.isDestroyed) return;

    this.clearReconnectTimeout();
    this.destroyHls(false);
    this.setStatus('connecting');

    if (window.Hls?.isSupported()) {
      this.hls = new window.Hls({
        lowLatencyMode: true,
        backBufferLength: 30,
        maxBufferLength: 10,
      });

      this.hls.loadSource(this.hlsUrl);
      this.hls.attachMedia(this.videoElement);

      this.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (!this.isPaused) {
          this.videoElement.play().catch(() => {});
        }
        this.setStatus('online');
        this.startStatsPolling();
      });

      this.hls.on(window.Hls.Events.ERROR, (_event, data) => {
        console.error(`[HLS ${this.camera.id}]`, data);
        if (data.fatal) {
          this.handleConnectionLost();
        }
      });
    } else if (this.videoElement.canPlayType('application/vnd.apple.mpegurl')) {
      this.videoElement.src = this.hlsUrl;
      this.videoElement.addEventListener('loadedmetadata', () => {
        if (!this.isPaused) this.videoElement.play().catch(() => {});
        this.setStatus('online');
        this.startStatsPolling();
      }, { once: true });
      this.videoElement.addEventListener('error', () => this.handleConnectionLost(), { once: true });
    } else {
      this.setStatus('error');
    }
  }

  startStatsPolling() {
    this.stopStatsPolling();
    this.statsInterval = setInterval(() => {
      if (this.status !== 'online') return;
      const latencyMs = Math.round((this.hls?.latency ?? 3) * 1000) || 3000;
      this.onStatsUpdate({
        fps: '--',
        latencyMs,
        quality: 85,
        bitrateKbps: 0,
      });
    }, 2000);
  }

  stopStatsPolling() {
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  handleConnectionLost() {
    if (this.isDestroyed) return;
    this.stopStatsPolling();
    this.destroyHls(false);
    this.setStatus('reconnecting');
    this.reconnectTimeout = setTimeout(() => this.connect(), this.reconnectDelayMs);
  }

  clearReconnectTimeout() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
  }

  destroyHls(full = true) {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (full) {
      this.videoElement.removeAttribute('src');
      this.videoElement.load();
    }
  }

  setStatus(status) {
    this.status = status;
    this.onStatusChange(status);
  }

  pause() {
    this.isPaused = true;
    this.videoElement.pause();
  }

  play() {
    this.isPaused = false;
    this.videoElement.play().catch(() => {});
  }

  toggleMute() {
    this.videoElement.muted = !this.videoElement.muted;
    return this.videoElement.muted;
  }

  captureScreenshot(filename) {
    const video = this.videoElement;
    if (!video.videoWidth) return null;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);

    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename ?? `${this.camera.id}_${Date.now()}.png`;
    link.click();
    return dataUrl;
  }

  requestFullscreen(container) {
    const target = container ?? this.videoElement;
    return target.requestFullscreen?.() ?? target.webkitRequestFullscreen?.();
  }

  destroy() {
    this.isDestroyed = true;
    this.clearReconnectTimeout();
    this.stopStatsPolling();
    this.destroyHls(true);
    this.setStatus('offline');
  }
}
