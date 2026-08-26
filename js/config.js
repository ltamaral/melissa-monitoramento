/**

 * Configuração central do sistema de monitoramento.

 */

export const CONFIG = {

  /** URL base do servidor WebRTC (Raspberry Pi / FastAPI) — futuro */

  STREAM_API_BASE: 'http://localhost:8000',



  /** URL base do bridge RTSP→HLS (câmera Yoosee) */

  HLS_BRIDGE_BASE: 'http://localhost:8888',



  OFFER_ENDPOINT: '/offer-client',

  STATS_INTERVAL_MS: 1000,

  RECONNECT_DELAY_MS: 3000,

  MAX_FLIGHT_PATH_POINTS: 500,



  MAP: {

    center: [-23.5505, -46.6333],

    zoom: 14,

    minZoom: 10,

    maxZoom: 19,

    tileUrl: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    tileAttribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',

  },



  /**

   * Câmeras monitoradas.

   * streamType: 'hls' (Yoosee/RTSP via bridge) | 'webrtc' (Raspberry Pi)

   */

  CAMERAS: [

    {

      id: 'sala-yoosee',

      name: 'Sala',

      label: 'SALA',

      color: '#00d4aa',

      streamType: 'hls',

      hlsUrl: 'http://localhost:8888/hls/sala/stream.m3u8',

      initialPosition: { lat: -23.5505, lng: -46.6333, altitude: 0 },

    },

    // Descomente quando o Raspberry Pi WebRTC estiver pronto:

    // {

    //   id: 'drone-01',

    //   name: 'Drone Alpha',

    //   label: 'DRN-01',

    //   color: '#3b82f6',

    //   streamType: 'webrtc',

    //   endpoint: '/offer-client',

    //   params: { camera_id: 'drone-01' },

    //   initialPosition: { lat: -23.5480, lng: -46.6380, altitude: 95 },

    // },

  ],



  TELEMETRY_WS_URL: null,

  TELEMETRY_MOCK_INTERVAL_MS: 2000,

};


