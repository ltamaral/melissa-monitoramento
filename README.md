# Melissa Monitoramento

Centro de operações web para visualização de câmeras de drones em tempo real via **WebRTC**, com **mapa interativo Leaflet** e painel de telemetria.

## Estrutura do Projeto

```
Melissa_Monitoramento/
├── index.html          # Interface principal
├── css/
│   └── styles.css      # Tema dark ops + estilos do mapa
├── js/
│   ├── config.js       # Configuração (API, câmeras, mapa)
│   ├── app.js          # Orquestração: grid, WebRTC, mapa, telemetria
│   ├── webrtc-client.js # Cliente WebRTC (handshake SDP + reconexão)
│   ├── map-manager.js  # Mapa Leaflet (marcadores, rotas, sync vídeo)
│   └── telemetry.js    # Telemetria mock / WebSocket
└── README.md
```

## Execução Local

Como o projeto usa **ES Modules**, é necessário servir via HTTP (não abra `index.html` diretamente no navegador).

### Opção 1 — Python

```bash
cd Melissa_Monitoramento
python -m http.server 5500
```

Acesse: `http://localhost:5500`

### Opção 2 — Node.js (npx)

```bash
npx serve . -p 5500
```

### Opção 3 — Integrar ao FastAPI

Sirva os arquivos estáticos no backend:

```python
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

app = FastAPI()
app.mount("/", StaticFiles(directory="Melissa_Monitoramento", html=True), name="static")
```

---

## Configuração

Edite `js/config.js`:

```javascript
export const CONFIG = {
  STREAM_API_BASE: 'http://IP_DO_RASPBERRY:8000',  // URL do FastAPI
  TELEMETRY_WS_URL: 'ws://IP_DO_RASPBERRY:8000/ws/telemetry',  // ou null para mock
  CAMERAS: [ /* lista de drones */ ],
  MAP: { center: [-23.5505, -46.6333], zoom: 14 },
};
```

---

## Integração WebRTC (Backend FastAPI)

### Endpoint esperado

| Método | Rota | Descrição |
|--------|------|-----------|
| `POST` | `/offer-client` | Handshake SDP WebRTC |

### Request (enviado pelo frontend)

```json
{
  "sdp": "v=0\r\no=- ...",
  "type": "offer",
  "camera_id": "drone-01"
}
```

### Response (esperada pelo frontend)

```json
{
  "sdp": "v=0\r\no=- ...",
  "type": "answer"
}
```

### Exemplo mínimo FastAPI

```python
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Restrinja em produção
    allow_methods=["*"],
    allow_headers=["*"],
)

class OfferRequest(BaseModel):
    sdp: str
    type: str
    camera_id: str | None = None

class AnswerResponse(BaseModel):
    sdp: str
    type: str = "answer"

@app.post("/offer-client")
async def offer_client(body: OfferRequest):
    # 1. Criar RTCPeerConnection no servidor
    # 2. setRemoteDescription(offer do cliente)
    # 3. Adicionar tracks de vídeo/áudio da câmera
    # 4. createAnswer() + setLocalDescription()
    # 5. Retornar SDP answer
    answer_sdp = "..."  # SDP gerado pelo aiortc / seu stack WebRTC
    return AnswerResponse(sdp=answer_sdp)
```

### CORS — obrigatório

O frontend roda em origem diferente do backend. Sem CORS, o `fetch('/offer-client')` falha silenciosamente ou com erro de rede.

---

## Integração Telemetria GPS (WebSocket)

Quando `TELEMETRY_WS_URL` estiver configurado, o frontend conecta em:

```
ws://servidor:8000/ws/telemetry?camera_id=drone-01
```

### Formato JSON esperado (por mensagem)

```json
{
  "latitude": -23.54801,
  "longitude": -46.63802,
  "altitude": 95,
  "speed": 32,
  "heading": 145,
  "battery": 78,
  "signal": "4G",
  "signal_strength": 85
}
```

Campos alternativos aceitos: `lat`, `lng`, `lon`, `alt`, `speed_kmh`, `battery_percent`, `connection_type`.

Com `TELEMETRY_WS_URL: null`, dados **mockados** são gerados para demonstração.

---

## Funcionalidades

| Recurso | Descrição |
|---------|-----------|
| **Layouts** | 1×1, 2×2, Vídeo + Mapa (split) |
| **WebRTC** | Player HTML5 nativo, reconexão automática |
| **Controles** | Play/Pause, Screenshot, Mute, Fullscreen, Localizar no mapa |
| **Mapa** | Leaflet + CartoDB Dark Matter, marcadores customizados |
| **Rastro** | Polyline do percurso (até 500 pontos/drone) |
| **Sync** | Clique no marcador → foca vídeo; clique no card → centraliza mapa |
| **HUD** | Bateria, sinal, GPS, altitude, velocidade, heading |
| **Status** | Online/Offline sincronizado entre vídeo e marcador do mapa |

---

## Layouts de Visualização

- **1×1** — Uma câmera em tela cheia
- **2×2** — Grid com 4 feeds simultâneos
- **Vídeo + Mapa** — Split 45/55: 2 câmeras à esquerda, mapa + sidebar de telemetria à direita

---

## Produção — Checklist

1. Configurar `STREAM_API_BASE` com IP/hostname real do Raspberry Pi
2. Habilitar HTTPS (WebRTC exige contexto seguro em produção, exceto localhost)
3. Restringir CORS às origens autorizadas
4. Conectar `TELEMETRY_WS_URL` ao WebSocket real do backend
5. Ajustar `initialPosition` de cada câmera em `config.js` para a área de operação
6. Considerar TURN server se drones estiverem atrás de NAT restritivo

---

## Dependências Externas (CDN)

- [Leaflet 1.9.4](https://leafletjs.com/)
- [Google Fonts](https://fonts.google.com/) — Inter + JetBrains Mono
- Tiles: [CartoDB Dark Matter](https://carto.com/basemaps/) (sem API key)

Nenhum build step ou `npm install` necessário.
