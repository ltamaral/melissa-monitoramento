/**
 * Gerenciador de telemetria — dados mockados com suporte futuro a WebSocket.
 */
export class TelemetryManager {
  /**
   * @param {object} options
   * @param {string} options.cameraId
   * @param {function} options.onUpdate - Callback com dados de telemetria
   * @param {string|null} options.wsUrl - URL WebSocket (null = mock)
   * @param {number} options.mockIntervalMs
   */
  constructor({ cameraId, onUpdate, wsUrl = null, mockIntervalMs = 2000, initialPosition = null }) {
    this.cameraId = cameraId;
    this.onUpdate = onUpdate;
    this.wsUrl = wsUrl;
    this.mockIntervalMs = mockIntervalMs;
    this.initialPosition = initialPosition;

    this.ws = null;
    this.mockInterval = null;
    this.mockState = this.generateInitialMock();
  }

  start() {
    if (this.wsUrl) {
      this.connectWebSocket();
    } else {
      this.startMock();
    }
  }

  stop() {
    if (this.mockInterval) {
      clearInterval(this.mockInterval);
      this.mockInterval = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  connectWebSocket() {
    try {
      const url = `${this.wsUrl}?camera_id=${encodeURIComponent(this.cameraId)}`;
      this.ws = new WebSocket(url);

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.onUpdate(this.normalizeTelemetry(data));
        } catch (err) {
          console.warn(`[Telemetry ${this.cameraId}] Mensagem inválida:`, err);
        }
      };

      this.ws.onclose = () => {
        setTimeout(() => {
          if (!this.mockInterval) this.connectWebSocket();
        }, 5000);
      };

      this.ws.onerror = () => {
        this.ws?.close();
      };
    } catch (err) {
      console.warn(`[Telemetry ${this.cameraId}] WebSocket indisponível, usando mock:`, err);
      this.startMock();
    }
  }

  startMock() {
    this.mockInterval = setInterval(() => {
      this.mockState = this.evolveMock(this.mockState);
      this.onUpdate({ ...this.mockState, source: 'mock' });
    }, this.mockIntervalMs);

    this.onUpdate({ ...this.mockState, source: 'mock' });
  }

  generateInitialMock() {
    const baseLat = this.initialPosition?.lat ?? -23.5505 + Math.random() * 0.01;
    const baseLng = this.initialPosition?.lng ?? -46.6333 + Math.random() * 0.01;
    const baseAlt = this.initialPosition?.altitude ?? 80 + Math.floor(Math.random() * 40);

    return {
      battery: 65 + Math.floor(Math.random() * 30),
      signal: Math.random() > 0.5 ? 'Wi-Fi' : '4G',
      signalStrength: 70 + Math.floor(Math.random() * 25),
      latitude: baseLat,
      longitude: baseLng,
      altitude: baseAlt,
      speed: 25 + Math.floor(Math.random() * 20),
      heading: Math.floor(Math.random() * 360),
    };
  }

  evolveMock(prev) {
    const battery = Math.max(5, prev.battery - (Math.random() < 0.3 ? 1 : 0));
    const speed = Math.max(0, Math.min(80, prev.speed + (Math.random() - 0.5) * 8));
    const altitude = Math.max(10, Math.min(200, prev.altitude + (Math.random() - 0.5) * 5));
    const heading = (prev.heading + (Math.random() - 0.5) * 15 + 360) % 360;

    return {
      battery,
      signal: prev.signal,
      signalStrength: Math.max(20, Math.min(100, prev.signalStrength + (Math.random() - 0.5) * 10)),
      latitude: prev.latitude + (Math.random() - 0.5) * 0.0001,
      longitude: prev.longitude + (Math.random() - 0.5) * 0.0001,
      altitude: Math.round(altitude),
      speed: Math.round(speed),
      heading: Math.round(heading),
    };
  }

  normalizeTelemetry(raw) {
    return {
      battery: raw.battery ?? raw.battery_percent ?? 0,
      signal: raw.signal ?? raw.connection_type ?? 'N/A',
      signalStrength: raw.signalStrength ?? raw.signal_strength ?? 0,
      latitude: raw.latitude ?? raw.lat ?? 0,
      longitude: raw.longitude ?? raw.lng ?? raw.lon ?? 0,
      altitude: raw.altitude ?? raw.alt ?? 0,
      speed: raw.speed ?? raw.speed_kmh ?? 0,
      heading: raw.heading ?? 0,
      source: 'websocket',
    };
  }
}
