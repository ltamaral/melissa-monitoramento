/**
 * Cliente WebRTC para receber streams de vídeo do backend FastAPI.
 * Realiza handshake SDP via POST /offer-client e gerencia reconexão automática.
 */
export class WebRTCStreamClient {
  /**
   * @param {object} options
   * @param {HTMLVideoElement} options.videoElement
   * @param {object} options.camera - Config da câmera (id, endpoint, params)
   * @param {string} options.apiBase - URL base da API
   * @param {function} [options.onStatusChange] - Callback de mudança de status
   * @param {function} [options.onStatsUpdate] - Callback com métricas (fps, latency, quality)
   */
  constructor({ videoElement, camera, apiBase, onStatusChange, onStatsUpdate, reconnectDelayMs = 3000, statsIntervalMs = 1000 }) {
    this.videoElement = videoElement;
    this.camera = camera;
    this.apiBase = apiBase.replace(/\/$/, '');
    this.onStatusChange = onStatusChange ?? (() => {});
    this.onStatsUpdate = onStatsUpdate ?? (() => {});
    this.reconnectDelayMs = reconnectDelayMs;
    this.statsIntervalMs = statsIntervalMs;

    this.pc = null;
    this.statsInterval = null;
    this.reconnectTimeout = null;
    this.reconnectAttempts = 0;
    this.isDestroyed = false;
    this.isPaused = false;
    this.status = 'offline'; // offline | connecting | online | reconnecting | error

    /** @type {MediaStream|null} */
    this.remoteStream = null;
  }

  /** Inicia ou reinicia a conexão WebRTC */
  async connect() {
    if (this.isDestroyed) return;

    this.clearReconnectTimeout();
    this.cleanupPeerConnection(false);
    this.setStatus('connecting');

    try {
      this.pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });

      this.pc.addTransceiver('video', { direction: 'recvonly' });
      this.pc.addTransceiver('audio', { direction: 'recvonly' });

      this.pc.ontrack = (event) => {
        const [stream] = event.streams;
        if (!stream) return;

        this.remoteStream = stream;
        this.videoElement.srcObject = stream;

        if (!this.isPaused) {
          this.videoElement.play().catch(() => {});
        }

        this.setStatus('online');
        this.reconnectAttempts = 0;
        this.startStatsPolling();
      };

      this.pc.onconnectionstatechange = () => {
        const state = this.pc?.connectionState;
        if (state === 'connected') {
          this.setStatus('online');
        } else if (state === 'failed' || state === 'disconnected' || state === 'closed') {
          this.handleConnectionLost();
        }
      };

      this.pc.oniceconnectionstatechange = () => {
        const state = this.pc?.iceConnectionState;
        if (state === 'failed' || state === 'disconnected') {
          this.handleConnectionLost();
        }
      };

      const offer = await this.pc.createOffer({
        offerToReceiveVideo: true,
        offerToReceiveAudio: true,
      });

      await this.pc.setLocalDescription(offer);

      const answer = await this.performHandshake(offer.sdp);

      await this.pc.setRemoteDescription(
        new RTCSessionDescription({ type: 'answer', sdp: answer })
      );
    } catch (error) {
      console.error(`[WebRTC ${this.camera.id}] Erro na conexão:`, error);
      this.handleConnectionLost(error.message);
    }
  }

  /**
   * Envia SDP offer ao backend e retorna SDP answer.
   * @param {string} sdpOffer
   * @returns {Promise<string>}
   */
  async performHandshake(sdpOffer) {
    const endpoint = this.camera.endpoint ?? '/offer-client';
    const url = `${this.apiBase}${endpoint}`;

    const body = {
      sdp: sdpOffer,
      type: 'offer',
      ...this.camera.params,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Handshake falhou (${response.status}): ${text || response.statusText}`);
    }

    const data = await response.json();

    if (!data.sdp) {
      throw new Error('Resposta do servidor não contém SDP answer');
    }

    return data.sdp;
  }

  /** Inicia polling de estatísticas RTCPeerConnection */
  startStatsPolling() {
    this.stopStatsPolling();

    this.statsInterval = setInterval(async () => {
      if (!this.pc || this.pc.connectionState !== 'connected') return;

      try {
        const stats = await this.extractStats();
        this.onStatsUpdate(stats);
      } catch {
        /* stats indisponíveis momentaneamente */
      }
    }, this.statsIntervalMs);
  }

  stopStatsPolling() {
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  /**
   * Extrai FPS, latência estimada e qualidade do sinal a partir de getStats().
   * @returns {Promise<{fps: number, latencyMs: number, quality: number, bitrateKbps: number}>}
   */
  async extractStats() {
    const report = await this.pc.getStats();
    let fps = 0;
    let latencyMs = 0;
    let packetsLost = 0;
    let packetsReceived = 0;
    let bitrateKbps = 0;
    let jitterMs = 0;

    report.forEach((stat) => {
      if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
        fps = stat.framesPerSecond ?? fps;
        packetsLost = stat.packetsLost ?? packetsLost;
        packetsReceived = stat.packetsReceived ?? packetsReceived;
        jitterMs = (stat.jitter ?? 0) * 1000;

        if (stat.bytesReceived && stat.timestamp) {
          if (this._lastBytesReceived !== undefined && this._lastStatsTimestamp) {
            const bytesDelta = stat.bytesReceived - this._lastBytesReceived;
            const timeDelta = (stat.timestamp - this._lastStatsTimestamp) / 1000;
            if (timeDelta > 0) {
              bitrateKbps = Math.round((bytesDelta * 8) / timeDelta / 1000);
            }
          }
          this._lastBytesReceived = stat.bytesReceived;
          this._lastStatsTimestamp = stat.timestamp;
        }
      }

      if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
        latencyMs = stat.currentRoundTripTime
          ? Math.round(stat.currentRoundTripTime * 1000)
          : latencyMs;
      }
    });

    const totalPackets = packetsLost + packetsReceived;
    const lossRate = totalPackets > 0 ? packetsLost / totalPackets : 0;

    // Qualidade 0-100 baseada em perda de pacotes, jitter e latência
    let quality = 100;
    quality -= Math.min(lossRate * 500, 40);
    quality -= Math.min(jitterMs * 2, 30);
    quality -= Math.min(latencyMs / 10, 30);
    quality = Math.max(0, Math.min(100, Math.round(quality)));

    return { fps: Math.round(fps), latencyMs, quality, bitrateKbps, jitterMs };
  }

  handleConnectionLost(reason = '') {
    if (this.isDestroyed) return;

    this.stopStatsPolling();
    this.cleanupPeerConnection(false);
    this.videoElement.srcObject = null;
    this.remoteStream = null;
    this.setStatus('reconnecting', reason);
    this.scheduleReconnect();
  }

  scheduleReconnect() {
    this.clearReconnectTimeout();

    this.reconnectAttempts += 1;

    this.reconnectTimeout = setTimeout(() => {
      if (!this.isDestroyed) {
        this.connect();
      }
    }, this.reconnectDelayMs);
  }

  clearReconnectTimeout() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
  }

  cleanupPeerConnection(fullDestroy = true) {
    this.stopStatsPolling();

    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;

      try {
        this.pc.close();
      } catch {
        /* peer já fechado */
      }
      this.pc = null;
    }

    if (fullDestroy) {
      this._lastBytesReceived = undefined;
      this._lastStatsTimestamp = undefined;
    }
  }

  /**
   * @param {'offline'|'connecting'|'online'|'reconnecting'|'error'} status
   * @param {string} [detail]
   */
  setStatus(status, detail = '') {
    this.status = status;
    this.onStatusChange(status, detail);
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

  /** Captura frame atual como download PNG */
  captureScreenshot(filename) {
    const video = this.videoElement;
    if (!video.videoWidth) return null;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0);

    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename ?? `${this.camera.id}_${Date.now()}.png`;
    link.click();

    return dataUrl;
  }

  /** Solicita fullscreen no container do player */
  requestFullscreen(container) {
    const target = container ?? this.videoElement;
    if (target.requestFullscreen) {
      return target.requestFullscreen();
    }
    if (target.webkitRequestFullscreen) {
      return target.webkitRequestFullscreen();
    }
  }

  destroy() {
    this.isDestroyed = true;
    this.clearReconnectTimeout();
    this.cleanupPeerConnection(true);
    this.videoElement.srcObject = null;
    this.setStatus('offline');
  }
}
