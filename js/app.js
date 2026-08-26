/**
 * Aplicação principal — grid de câmeras, WebRTC, mapa Leaflet e telemetria.
 */
import { CONFIG } from './config.js';
import { WebRTCStreamClient } from './webrtc-client.js';
import { HLSStreamClient } from './hls-client.js';
import { TelemetryManager } from './telemetry.js';
import { MapManager } from './map-manager.js';

/** @type {Map<string, { client: WebRTCStreamClient, telemetry: TelemetryManager, element: HTMLElement, lastTelemetry: object, streamStatus: string }>} */
const cameraInstances = new Map();

let currentLayout = '1x1';
let focusedCameraId = null;
let mapManager = null;

// ─── DOM References ───────────────────────────────────────────────────────────

const dashboardEl = document.getElementById('dashboard');
const gridEl = document.getElementById('camera-grid');
const mapPanelEl = document.getElementById('map-panel');
const layoutButtons = document.querySelectorAll('[data-layout]');
const clockEl = document.getElementById('header-clock');
const focusedOverlay = document.getElementById('focused-overlay');
const focusedContainer = document.getElementById('focused-player-container');
const focusedTitle = document.getElementById('focused-title');
const closeFocusBtn = document.getElementById('close-focus-btn');
const telemetryCardsEl = document.getElementById('telemetry-cards');
const activeDronesCountEl = document.getElementById('active-drones-count');

// ─── Init ─────────────────────────────────────────────────────────────────────

function init() {
  renderTelemetrySidebar();
  renderCameraGrid();
  bindGlobalEvents();
  startClock();
}

// ─── Layout ───────────────────────────────────────────────────────────────────

function applyLayout(layout) {
  currentLayout = layout;
  dashboardEl.dataset.layout = layout;

  const showMap = layout === 'video-map';
  mapPanelEl.classList.toggle('hidden', !showMap);

  if (showMap) {
    if (!mapManager) {
      mapManager = new MapManager({
        containerId: 'map',
        onMarkerClick: handleMarkerClick,
        onMapReady: () => {
          mapManager.fitAllDrones();
          bindMapPopupButtons();
        },
      });
    }
    mapManager.init();
    setTimeout(() => mapManager?.invalidateSize(), 300);
  }

  renderCameraGrid();
}

function getLayoutCameraCount() {
  const map = { '1x1': 1, '2x2': 4, 'video-map': 2 };
  return map[currentLayout] ?? 4;
}

function renderCameraGrid() {
  gridEl.innerHTML = '';
  gridEl.dataset.layout = currentLayout === 'video-map' ? 'video-map-cameras' : currentLayout;

  const count = getLayoutCameraCount();
  const cameras = CONFIG.CAMERAS.slice(0, count);

  cameras.forEach((camera) => {
    const card = createCameraCard(camera);
    gridEl.appendChild(card);

    if (cameraInstances.has(camera.id)) {
      reattachCameraToCard(camera.id, card);
    } else {
      initCameraInstance(camera, card);
    }
  });

  cameraInstances.forEach((instance, id) => {
    if (!cameras.find((c) => c.id === id)) {
      instance.client.destroy();
      instance.telemetry.stop();
      cameraInstances.delete(id);
    }
  });

  updateActiveDronesCount();
}

function reattachCameraToCard(cameraId, cardEl) {
  const instance = cameraInstances.get(cameraId);
  if (!instance) return;

  const videoEl = cardEl.querySelector('.camera-video');
  const oldVideo = instance.element.querySelector('.camera-video');

  if (oldVideo?.srcObject) {
    videoEl.srcObject = oldVideo.srcObject;
    videoEl.play().catch(() => {});
  }

  instance.element = cardEl;
  instance.client.videoElement = videoEl;

  const overlayEl = cardEl.querySelector('.signal-overlay');
  updateCameraStatus(cardEl, instance.streamStatus, overlayEl);

  if (instance.lastTelemetry) {
    updateTelemetryHUD(cardEl, instance.lastTelemetry);
    updateSidebarCard(cameraId, instance.lastTelemetry, instance.streamStatus);
  }

  if (instance.lastStats) {
    updateCameraStats(cardEl, instance.lastStats);
  }

  const camera = CONFIG.CAMERAS.find((c) => c.id === cameraId);
  if (camera) bindCameraControls(cardEl, camera);
}

// ─── Camera Card Template ─────────────────────────────────────────────────────

function createCameraCard(camera) {
  const card = document.createElement('article');
  card.className = 'camera-card';
  card.dataset.cameraId = camera.id;
  card.innerHTML = `
    <div class="camera-viewport">
      <div class="viewport-frame" aria-hidden="true">
        <span class="corner corner-tl"></span>
        <span class="corner corner-tr"></span>
        <span class="corner corner-bl"></span>
        <span class="corner corner-br"></span>
      </div>
      <span class="rec-badge">● REC</span>

      <video class="camera-video" autoplay playsinline muted></video>

      <div class="signal-overlay" aria-hidden="true">
        <div class="signal-noise"></div>
        <div class="signal-message">
          <span class="signal-icon">⚠</span>
          <span class="signal-text">Sem Sinal</span>
          <span class="signal-sub">Tentando Reconectar...</span>
        </div>
      </div>

      <div class="camera-controls">
        <button class="ctrl-btn" data-action="play-pause" title="Play/Pause" aria-label="Play ou Pause">
          <svg class="icon-play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          <svg class="icon-pause hidden" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
        </button>
        <button class="ctrl-btn" data-action="screenshot" title="Screenshot" aria-label="Capturar frame">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="12" cy="12" r="4"/><path d="M8 3h2"/></svg>
        </button>
        <button class="ctrl-btn" data-action="mute" title="Mute/Unmute" aria-label="Silenciar áudio">
          <svg class="icon-unmuted" viewBox="0 0 24 24" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/></svg>
          <svg class="icon-muted hidden" viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>
        </button>
        <button class="ctrl-btn" data-action="fullscreen" title="Tela cheia" aria-label="Tela cheia">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3"/></svg>
        </button>
        <button class="ctrl-btn" data-action="locate" title="Localizar no mapa" aria-label="Localizar no mapa">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/><circle cx="12" cy="9" r="2.5"/></svg>
        </button>
      </div>

      <aside class="telemetry-hud">
        <div class="hud-row">
          <span class="hud-label">BAT</span>
          <div class="hud-bar-wrap"><div class="hud-bar" data-field="battery-bar"></div></div>
          <span class="hud-value" data-field="battery">--%</span>
        </div>
        <div class="hud-row">
          <span class="hud-label">SIG</span>
          <span class="hud-value" data-field="signal">--</span>
          <span class="hud-signal-bars" data-field="signal-bars"></span>
        </div>
        <div class="hud-row">
          <span class="hud-label">GPS</span>
          <span class="hud-value hud-gps" data-field="gps">--, --</span>
        </div>
        <div class="hud-row">
          <span class="hud-label">ALT</span>
          <span class="hud-value" data-field="altitude">-- m</span>
        </div>
        <div class="hud-row">
          <span class="hud-label">VEL</span>
          <span class="hud-value" data-field="speed">-- km/h</span>
        </div>
        <div class="hud-row">
          <span class="hud-label">HDG</span>
          <span class="hud-value" data-field="heading">--°</span>
          <span class="hud-compass" data-field="compass">⬆</span>
        </div>
      </aside>
    </div>

    <header class="camera-header">
      <div class="camera-info">
        <span class="camera-label">${camera.label}</span>
        <span class="camera-name">${camera.name}</span>
      </div>
      <div class="camera-status">
        <span class="status-dot" data-field="status-dot"></span>
        <span class="status-text" data-field="status-text">Offline</span>
      </div>
      <div class="camera-metrics">
        <span class="metric"><span data-field="fps">--</span> FPS</span>
        <span class="metric"><span data-field="latency">--</span> ms</span>
        <span class="metric"><span data-field="quality">--</span>%</span>
      </div>
      <button class="btn-focus" data-action="focus" title="Modo focado" aria-label="Expandir câmera">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
      </button>
    </header>
  `;

  bindCameraControls(card, camera);

  card.addEventListener('click', (e) => {
    if (e.target.closest('[data-action]')) return;
    highlightCamera(camera.id);
    if (mapManager) mapManager.selectDrone(camera.id);
  });

  return card;
}

// ─── Camera Instance ──────────────────────────────────────────────────────────

function initCameraInstance(camera, cardEl) {
  if (cameraInstances.has(camera.id)) return;

  const videoEl = cardEl.querySelector('.camera-video');
  const overlayEl = cardEl.querySelector('.signal-overlay');

  const instanceData = {
    element: cardEl,
    lastTelemetry: null,
    lastStats: null,
    streamStatus: 'offline',
  };

  const isHls = camera.streamType === 'hls';

  const client = isHls
    ? new HLSStreamClient({
        videoElement: videoEl,
        camera,
        reconnectDelayMs: CONFIG.RECONNECT_DELAY_MS,
        onStatusChange: (status) => {
          instanceData.streamStatus = status;
          updateCameraStatus(cardEl, status, overlayEl);
          mapManager?.updateDroneStatus(camera.id, status);
          updateSidebarCard(camera.id, instanceData.lastTelemetry, status);
          updateActiveDronesCount();
        },
        onStatsUpdate: (stats) => {
          instanceData.lastStats = stats;
          updateCameraStats(cardEl, stats);
        },
      })
    : new WebRTCStreamClient({
        videoElement: videoEl,
        camera,
        apiBase: CONFIG.STREAM_API_BASE,
        reconnectDelayMs: CONFIG.RECONNECT_DELAY_MS,
        statsIntervalMs: CONFIG.STATS_INTERVAL_MS,
        onStatusChange: (status) => {
          instanceData.streamStatus = status;
          updateCameraStatus(cardEl, status, overlayEl);
          mapManager?.updateDroneStatus(camera.id, status);
          updateSidebarCard(camera.id, instanceData.lastTelemetry, status);
          updateActiveDronesCount();
        },
        onStatsUpdate: (stats) => {
          instanceData.lastStats = stats;
          updateCameraStats(cardEl, stats);
        },
      });

  const telemetry = new TelemetryManager({
    cameraId: camera.id,
    wsUrl: CONFIG.TELEMETRY_WS_URL,
    mockIntervalMs: CONFIG.TELEMETRY_MOCK_INTERVAL_MS,
    initialPosition: camera.initialPosition,
    onUpdate: (data) => {
      instanceData.lastTelemetry = data;
      updateTelemetryHUD(cardEl, data);
      updateSidebarCard(camera.id, data, instanceData.streamStatus);
      mapManager?.updateDrone(camera.id, data, instanceData.streamStatus);
    },
  });

  cameraInstances.set(camera.id, { ...instanceData, client, telemetry });

  client.connect();
  telemetry.start();
}

// ─── UI Updates ───────────────────────────────────────────────────────────────

function updateCameraStatus(cardEl, status, overlayEl) {
  const dot = cardEl.querySelector('[data-field="status-dot"]');
  const text = cardEl.querySelector('[data-field="status-text"]');

  dot.dataset.status = status;

  const labels = {
    offline: 'Offline',
    connecting: 'Conectando...',
    online: 'Online',
    reconnecting: 'Reconectando...',
    error: 'Erro',
  };

  text.textContent = labels[status] ?? status;

  const isLive = status === 'online';
  overlayEl.classList.toggle('hidden', isLive);
  cardEl.classList.toggle('is-live', isLive);
  cardEl.classList.toggle('is-reconnecting', status === 'reconnecting' || status === 'connecting');
  cardEl.classList.toggle('is-offline', status === 'offline' || status === 'error');
}

function updateCameraStats(cardEl, stats) {
  cardEl.querySelector('[data-field="fps"]').textContent = stats.fps || '--';
  cardEl.querySelector('[data-field="latency"]').textContent = stats.latencyMs || '--';
  cardEl.querySelector('[data-field="quality"]').textContent = stats.quality ?? '--';

  const qualityEl = cardEl.querySelector('[data-field="quality"]');
  if (stats.quality >= 70) qualityEl.style.color = 'var(--color-success)';
  else if (stats.quality >= 40) qualityEl.style.color = 'var(--color-warning)';
  else qualityEl.style.color = 'var(--color-danger)';
}

function updateTelemetryHUD(cardEl, data) {
  const batteryBar = cardEl.querySelector('[data-field="battery-bar"]');
  batteryBar.style.width = `${data.battery}%`;
  cardEl.querySelector('[data-field="battery"]').textContent = `${data.battery}%`;

  if (data.battery <= 20) batteryBar.style.background = 'var(--color-danger)';
  else if (data.battery <= 40) batteryBar.style.background = 'var(--color-warning)';
  else batteryBar.style.background = 'var(--color-success)';

  cardEl.querySelector('[data-field="signal"]').textContent = data.signal;
  cardEl.querySelector('[data-field="signal-bars"]').innerHTML = renderSignalBars(data.signalStrength);
  cardEl.querySelector('[data-field="gps"]').textContent =
    `${data.latitude.toFixed(5)}, ${data.longitude.toFixed(5)}`;
  cardEl.querySelector('[data-field="altitude"]').textContent = `${data.altitude} m`;
  cardEl.querySelector('[data-field="speed"]').textContent = `${data.speed} km/h`;
  cardEl.querySelector('[data-field="heading"]').textContent = `${data.heading}°`;

  const compass = cardEl.querySelector('[data-field="compass"]');
  if (compass) compass.style.transform = `rotate(${data.heading}deg)`;
}

function renderSignalBars(strength) {
  const bars = 4;
  const active = Math.ceil((strength / 100) * bars);
  return Array.from({ length: bars }, (_, i) =>
    `<span class="sig-bar ${i < active ? 'active' : ''}"></span>`
  ).join('');
}

// ─── Sidebar Telemetria ───────────────────────────────────────────────────────

function renderTelemetrySidebar() {
  telemetryCardsEl.innerHTML = CONFIG.CAMERAS.map((camera) => `
    <article class="telemetry-card" data-camera-id="${camera.id}" style="--card-accent: ${camera.color}">
      <header class="telemetry-card-header">
        <span class="telemetry-card-label">${camera.label}</span>
        <span class="telemetry-card-status" data-field="sidebar-status">Offline</span>
      </header>
      <div class="telemetry-card-body">
        <div class="tc-row"><span>GPS</span><span data-field="sidebar-gps">--</span></div>
        <div class="tc-row"><span>Altitude</span><span data-field="sidebar-alt">-- m</span></div>
        <div class="tc-row"><span>Velocidade</span><span data-field="sidebar-speed">-- km/h</span></div>
        <div class="tc-row"><span>Heading</span><span data-field="sidebar-heading">--°</span></div>
        <div class="tc-row"><span>Bateria</span><span data-field="sidebar-battery">--%</span></div>
        <div class="tc-row"><span>Sinal</span><span data-field="sidebar-signal">--</span></div>
      </div>
      <button class="telemetry-card-btn" data-action="focus-from-sidebar" data-camera-id="${camera.id}">
        Focar vídeo
      </button>
    </article>
  `).join('');

  telemetryCardsEl.querySelectorAll('[data-action="focus-from-sidebar"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleMarkerClick(btn.dataset.cameraId);
    });
  });

  telemetryCardsEl.querySelectorAll('.telemetry-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-action]')) return;
      const cameraId = card.dataset.cameraId;
      highlightCamera(cameraId);
      mapManager?.selectDrone(cameraId);
    });
  });
}

function updateSidebarCard(cameraId, data, status) {
  const card = telemetryCardsEl.querySelector(`[data-camera-id="${cameraId}"]`);
  if (!card || !data) return;

  const statusEl = card.querySelector('[data-field="sidebar-status"]');
  statusEl.textContent = status === 'online' ? 'Online' : status === 'reconnecting' ? 'Reconectando' : 'Offline';
  statusEl.dataset.status = status;

  card.querySelector('[data-field="sidebar-gps"]').textContent =
    `${data.latitude.toFixed(5)}, ${data.longitude.toFixed(5)}`;
  card.querySelector('[data-field="sidebar-alt"]').textContent = `${data.altitude} m`;
  card.querySelector('[data-field="sidebar-speed"]').textContent = `${data.speed} km/h`;
  card.querySelector('[data-field="sidebar-heading"]').textContent = `${data.heading}°`;
  card.querySelector('[data-field="sidebar-battery"]').textContent = `${data.battery}%`;
  card.querySelector('[data-field="sidebar-signal"]').textContent = `${data.signal} (${data.signalStrength}%)`;
}

function updateActiveDronesCount() {
  const online = [...cameraInstances.values()].filter((i) => i.streamStatus === 'online').length;
  const total = CONFIG.CAMERAS.length;
  activeDronesCountEl.textContent = `${online} online / ${total}`;
  const sidebarBadge = document.getElementById('sidebar-drones-badge');
  if (sidebarBadge) sidebarBadge.textContent = `${online} ativos`;
}

function highlightCamera(cameraId) {
  document.querySelectorAll('.camera-card').forEach((c) => {
    c.classList.toggle('is-selected', c.dataset.cameraId === cameraId);
  });

  document.querySelectorAll('.telemetry-card').forEach((c) => {
    c.classList.toggle('is-selected', c.dataset.cameraId === cameraId);
  });
}

// ─── Video ↔ Map Sync ─────────────────────────────────────────────────────────

function handleMarkerClick(cameraId) {
  highlightCamera(cameraId);

  if (currentLayout !== 'video-map') {
    applyLayout('video-map');
    layoutButtons.forEach((b) => b.classList.toggle('active', b.dataset.layout === 'video-map'));
  }

  const card = document.querySelector(`.camera-card[data-camera-id="${cameraId}"]`);
  if (card) {
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else {
    openFocusedView(cameraId);
    return;
  }

  mapManager?.selectDrone(cameraId);
}

function bindMapPopupButtons() {
  document.getElementById('map')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.popup-focus-btn');
    if (btn) handleMarkerClick(btn.dataset.droneId);
  });
}

// ─── Controls ─────────────────────────────────────────────────────────────────

function bindCameraControls(cardEl, camera) {
  cardEl.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = btn.dataset.action;
      const instance = cameraInstances.get(camera.id);
      if (!instance) return;

      const { client, element } = instance;
      const videoEl = element.querySelector('.camera-video');

      switch (action) {
        case 'play-pause': {
          const playIcon = btn.querySelector('.icon-play');
          const pauseIcon = btn.querySelector('.icon-pause');
          if (videoEl.paused) {
            client.play();
            playIcon.classList.add('hidden');
            pauseIcon.classList.remove('hidden');
          } else {
            client.pause();
            playIcon.classList.remove('hidden');
            pauseIcon.classList.add('hidden');
          }
          break;
        }
        case 'screenshot':
          client.captureScreenshot(`${camera.id}_${Date.now()}.png`);
          flashScreenshot(element);
          break;
        case 'mute': {
          const muted = client.toggleMute();
          btn.querySelector('.icon-unmuted').classList.toggle('hidden', muted);
          btn.querySelector('.icon-muted').classList.toggle('hidden', !muted);
          break;
        }
        case 'fullscreen':
          client.requestFullscreen(element.querySelector('.camera-viewport'));
          break;
        case 'focus':
          openFocusedView(camera.id);
          break;
        case 'locate':
          if (currentLayout !== 'video-map') {
            applyLayout('video-map');
            layoutButtons.forEach((b) => b.classList.toggle('active', b.dataset.layout === 'video-map'));
          }
          mapManager?.selectDrone(camera.id);
          highlightCamera(camera.id);
          break;
      }
    });
  });
}

function flashScreenshot(cardEl) {
  cardEl.classList.add('screenshot-flash');
  setTimeout(() => cardEl.classList.remove('screenshot-flash'), 200);
}

function bindGlobalEvents() {
  layoutButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      layoutButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      focusedCameraId = null;
      focusedOverlay.classList.add('hidden');
      applyLayout(btn.dataset.layout);
    });
  });

  closeFocusBtn.addEventListener('click', closeFocusedView);

  focusedOverlay.addEventListener('click', (e) => {
    if (e.target === focusedOverlay) closeFocusedView();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && focusedCameraId) closeFocusedView();
  });
}

// ─── Focused View ─────────────────────────────────────────────────────────────

function openFocusedView(cameraId) {
  const instance = cameraInstances.get(cameraId);
  const camera = CONFIG.CAMERAS.find((c) => c.id === cameraId);
  if (!instance || !camera) return;

  focusedCameraId = cameraId;
  focusedTitle.textContent = `${camera.label} — ${camera.name}`;
  focusedOverlay.classList.remove('hidden');

  const clone = instance.element.cloneNode(true);
  focusedContainer.innerHTML = '';
  focusedContainer.appendChild(clone);

  bindCameraControls(clone, camera);

  const originalVideo = instance.element.querySelector('.camera-video');
  const cloneVideo = clone.querySelector('.camera-video');
  cloneVideo.srcObject = originalVideo.srcObject;

  clone.querySelector('[data-action="focus"]')?.remove();
  highlightCamera(cameraId);
  mapManager?.selectDrone(cameraId);
}

function closeFocusedView() {
  if (!focusedCameraId) return;

  const instance = cameraInstances.get(focusedCameraId);
  if (instance) {
    const originalVideo = instance.element.querySelector('.camera-video');
    const cloneVideo = focusedContainer.querySelector('.camera-video');
    if (cloneVideo?.srcObject) {
      originalVideo.srcObject = cloneVideo.srcObject;
      originalVideo.play().catch(() => {});
    }
  }

  focusedCameraId = null;
  focusedOverlay.classList.add('hidden');
  focusedContainer.innerHTML = '';
}

// ─── Clock ────────────────────────────────────────────────────────────────────

function startClock() {
  const tick = () => {
    clockEl.textContent = new Date().toLocaleString('pt-BR', {
      weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  };
  tick();
  setInterval(tick, 1000);
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', init);

window.addEventListener('beforeunload', () => {
  cameraInstances.forEach(({ client, telemetry }) => {
    client.destroy();
    telemetry.stop();
  });
  mapManager?.destroy();
});
