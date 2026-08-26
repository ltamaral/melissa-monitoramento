/**
 * Gerenciador do mapa Leaflet — marcadores, rotas e sincronização com vídeo.
 */
import { CONFIG } from './config.js';

/** Cores de status para marcadores */
const STATUS_COLORS = {
  online: '#22c55e',
  connecting: '#f59e0b',
  reconnecting: '#f59e0b',
  offline: '#ef4444',
  error: '#ef4444',
};

export class MapManager {
  /**
   * @param {object} options
   * @param {string} options.containerId - ID do elemento DOM do mapa
   * @param {function} options.onMarkerClick - Callback ao clicar no marcador (cameraId)
   * @param {function} [options.onMapReady]
   */
  constructor({ containerId, onMarkerClick, onMapReady }) {
    this.containerId = containerId;
    this.onMarkerClick = onMarkerClick ?? (() => {});
    this.onMapReady = onMapReady ?? (() => {});

    /** @type {L.Map|null} */
    this.map = null;

    /** @type {Map<string, { marker: L.Marker, path: L.Polyline, pathCoords: [number, number][], status: string, camera: object }>} */
    this.drones = new Map();

    this.selectedDroneId = null;
    this.isInitialized = false;
  }

  init() {
    if (this.isInitialized) {
      this.map?.invalidateSize();
      return;
    }

    const { center, zoom, minZoom, maxZoom, tileUrl, tileAttribution } = CONFIG.MAP;

    this.map = L.map(this.containerId, {
      center,
      zoom,
      minZoom,
      maxZoom,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer(tileUrl, {
      attribution: tileAttribution,
      subdomains: 'abcd',
      maxZoom,
    }).addTo(this.map);

    CONFIG.CAMERAS.forEach((camera) => this.addDrone(camera));

    this.isInitialized = true;
    this.onMapReady(this.map);

    setTimeout(() => this.map?.invalidateSize(), 200);
  }

  /**
   * Registra um drone no mapa com marcador e polyline de rastro.
   * @param {object} camera
   */
  addDrone(camera) {
    const pos = camera.initialPosition ?? { lat: CONFIG.MAP.center[0], lng: CONFIG.MAP.center[1] };
    const latlng = [pos.lat, pos.lng];

    const path = L.polyline([latlng], {
      color: camera.color ?? '#00d4aa',
      weight: 2,
      opacity: 0.7,
    }).addTo(this.map);

    const marker = L.marker(latlng, {
      icon: this.createDroneIcon(camera, 'offline', 0),
      title: camera.name,
      riseOnHover: true,
    }).addTo(this.map);

    marker.bindPopup(this.buildPopupContent(camera, 'offline'));

    marker.on('click', () => {
      this.selectDrone(camera.id);
      this.onMarkerClick(camera.id);
    });

    this.drones.set(camera.id, {
      marker,
      path,
      pathCoords: [latlng],
      status: 'offline',
      camera,
    });
  }

  /**
   * Cria ícone SVG personalizado do drone com rotação por heading.
   */
  createDroneIcon(camera, status, heading = 0) {
    const color = STATUS_COLORS[status] ?? camera.color ?? '#00d4aa';
    const isSelected = this.selectedDroneId === camera.id;

    const html = `
      <div class="drone-marker ${isSelected ? 'selected' : ''}" style="--drone-color: ${color}; --heading: ${heading}deg">
        <div class="drone-icon-body">
          <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M16 4 L20 14 L16 12 L12 14 Z" fill="${color}" stroke="#fff" stroke-width="0.5"/>
            <circle cx="16" cy="16" r="4" fill="${color}" stroke="#fff" stroke-width="1"/>
            <path d="M4 16 L12 14 L12 18 Z" fill="${color}" opacity="0.8"/>
            <path d="M28 16 L20 14 L20 18 Z" fill="${color}" opacity="0.8"/>
            <path d="M16 28 L14 20 L18 20 Z" fill="${color}" opacity="0.8"/>
            <path d="M16 4 L16 8" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
        </div>
        <span class="drone-label">${camera.label}</span>
      </div>
    `;

    return L.divIcon({
      html,
      className: 'drone-marker-wrapper',
      iconSize: [48, 56],
      iconAnchor: [24, 28],
      popupAnchor: [0, -28],
    });
  }

  buildPopupContent(camera, status, telemetry = {}) {
    const statusLabel = {
      online: 'Online',
      offline: 'Offline',
      reconnecting: 'Reconectando',
      connecting: 'Conectando',
      error: 'Erro',
    };

    return `
      <div class="map-popup">
        <strong>${camera.name}</strong>
        <span class="popup-label">${camera.label}</span>
        <hr>
        <div>Status: ${statusLabel[status] ?? status}</div>
        ${telemetry.latitude ? `<div>GPS: ${telemetry.latitude.toFixed(5)}, ${telemetry.longitude.toFixed(5)}</div>` : ''}
        ${telemetry.altitude !== undefined ? `<div>Altitude: ${telemetry.altitude} m</div>` : ''}
        ${telemetry.speed !== undefined ? `<div>Velocidade: ${telemetry.speed} km/h</div>` : ''}
        ${telemetry.heading !== undefined ? `<div>Heading: ${telemetry.heading}°</div>` : ''}
        ${telemetry.battery !== undefined ? `<div>Bateria: ${telemetry.battery}%</div>` : ''}
        <button class="popup-focus-btn" data-drone-id="${camera.id}">Focar vídeo</button>
      </div>
    `;
  }

  /**
   * Atualiza posição, heading e telemetria do drone no mapa.
   */
  updateDrone(cameraId, telemetry, streamStatus) {
    const drone = this.drones.get(cameraId);
    if (!drone) return;

    const { latitude, longitude, heading = 0 } = telemetry;
    if (latitude == null || longitude == null) return;

    const newLatLng = L.latLng(latitude, longitude);
    const status = streamStatus ?? drone.status;

    drone.marker.setLatLng(newLatLng);
    drone.marker.setIcon(this.createDroneIcon(drone.camera, status, heading));
    drone.marker.setPopupContent(this.buildPopupContent(drone.camera, status, telemetry));

    const lastCoord = drone.pathCoords[drone.pathCoords.length - 1];
    const moved = !lastCoord ||
      Math.abs(lastCoord[0] - latitude) > 0.00001 ||
      Math.abs(lastCoord[1] - longitude) > 0.00001;

    if (moved) {
      drone.pathCoords.push([latitude, longitude]);

      if (drone.pathCoords.length > CONFIG.MAX_FLIGHT_PATH_POINTS) {
        drone.pathCoords.shift();
      }

      drone.path.setLatLngs(drone.pathCoords);
    }

    if (streamStatus) {
      drone.status = streamStatus;
    }
  }

  /** Atualiza apenas o status visual do marcador */
  updateDroneStatus(cameraId, status) {
    const drone = this.drones.get(cameraId);
    if (!drone) return;

    drone.status = status;
    drone.marker.setIcon(this.createDroneIcon(drone.camera, status, 0));
    drone.marker.setPopupContent(this.buildPopupContent(drone.camera, status));
  }

  selectDrone(cameraId) {
    this.selectedDroneId = cameraId;

    this.drones.forEach((d) => {
      d.marker.setIcon(this.createDroneIcon(d.camera, d.status, 0));
    });

    this.flyToDrone(cameraId);
    this.drones.get(cameraId)?.marker.openPopup();
  }

  flyToDrone(cameraId) {
    const drone = this.drones.get(cameraId);
    if (!drone || !this.map) return;

    this.map.flyTo(drone.marker.getLatLng(), Math.max(this.map.getZoom(), 15), {
      duration: 0.8,
    });
  }

  fitAllDrones() {
    if (!this.map || this.drones.size === 0) return;

    const bounds = L.latLngBounds(
      [...this.drones.values()].map((d) => d.marker.getLatLng())
    );
    this.map.fitBounds(bounds, { padding: [60, 60], maxZoom: 16 });
  }

  clearFlightPath(cameraId) {
    const drone = this.drones.get(cameraId);
    if (!drone) return;

    const current = drone.marker.getLatLng();
    drone.pathCoords = [[current.lat, current.lng]];
    drone.path.setLatLngs(drone.pathCoords);
  }

  invalidateSize() {
    this.map?.invalidateSize();
  }

  destroy() {
    this.drones.forEach(({ marker, path }) => {
      marker.remove();
      path.remove();
    });
    this.drones.clear();
    this.map?.remove();
    this.map = null;
    this.isInitialized = false;
  }
}
