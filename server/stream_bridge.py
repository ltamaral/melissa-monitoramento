"""
Bridge RTSP → HLS para câmeras Yoosee (e similares).
Converte o stream RTSP em HLS consumível pelo navegador.

Uso:
  cd server
  pip install -r requirements.txt
  python stream_bridge.py

Requer FFmpeg instalado: https://ffmpeg.org/download.html
"""
import os
import signal
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import uvicorn

load_dotenv()

RTSP_URL = os.getenv("RTSP_URL", "")
PORT = int(os.getenv("PORT", "8888"))
FFMPEG_PATH = os.getenv("FFMPEG_PATH", "")
HLS_DIR = Path(__file__).parent / "hls_output" / "sala"

ffmpeg_proc: subprocess.Popen | None = None


def resolve_ffmpeg() -> str | None:
    """Localiza o executável ffmpeg (PATH ou caminhos comuns no Windows)."""
    if FFMPEG_PATH and Path(FFMPEG_PATH).exists():
        return FFMPEG_PATH

    from shutil import which
    found = which("ffmpeg")
    if found:
        return found

    # Caminhos comuns após winget install Gyan.FFmpeg
    candidates = [
        Path.home() / "AppData/Local/Microsoft/WinGet/Links/ffmpeg.exe",
        Path("C:/ffmpeg/bin/ffmpeg.exe"),
        Path("C:/Program Files/ffmpeg/bin/ffmpeg.exe"),
    ]
    for path in candidates:
        if path.exists():
            return str(path)

    return None

app = FastAPI(title="Melissa RTSP Bridge")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def start_ffmpeg() -> None:
    global ffmpeg_proc

    if not RTSP_URL:
        print("ERRO: Defina RTSP_URL no arquivo server/.env")
        sys.exit(1)

    ffmpeg_bin = resolve_ffmpeg()
    if ffmpeg_bin is None:
        print("ERRO: FFmpeg não encontrado.")
        print("  - Feche e abra o PowerShell após instalar o FFmpeg")
        print("  - Ou defina FFMPEG_PATH no arquivo .env")
        print("  - Teste: ffmpeg -version")
        sys.exit(1)

    HLS_DIR.mkdir(parents=True, exist_ok=True)

    for f in HLS_DIR.glob("*"):
        f.unlink(missing_ok=True)

    cmd = [
        ffmpeg_bin,
        "-hide_banner", "-loglevel", "error",
        "-rtsp_transport", "tcp",
        "-fflags", "+genpts+discardcorrupt",
        "-flags", "low_delay",
        "-i", RTSP_URL,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-tune", "zerolatency",
        "-profile:v", "baseline",
        "-level", "3.1",
        "-pix_fmt", "yuv420p",
        "-g", "30",
        "-an",
        "-f", "hls",
        "-hls_time", "2",
        "-hls_list_size", "5",
        "-hls_flags", "delete_segments+append_list+omit_endlist",
        str(HLS_DIR / "stream.m3u8"),
    ]

    print(f"Iniciando FFmpeg → {HLS_DIR / 'stream.m3u8'}")
    print(f"RTSP: {RTSP_URL.split('@')[-1]}")  # não logar senha

    ffmpeg_proc = subprocess.Popen(cmd)


def stop_ffmpeg() -> None:
    global ffmpeg_proc
    if ffmpeg_proc and ffmpeg_proc.poll() is None:
        ffmpeg_proc.terminate()
        try:
            ffmpeg_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            ffmpeg_proc.kill()
    ffmpeg_proc = None


@app.on_event("startup")
def on_startup():
    start_ffmpeg()


@app.on_event("shutdown")
def on_shutdown():
    stop_ffmpeg()


@app.get("/health")
def health():
    running = ffmpeg_proc is not None and ffmpeg_proc.poll() is None
    return {"status": "ok" if running else "ffmpeg_stopped", "rtsp_configured": bool(RTSP_URL)}


HLS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/hls/sala", StaticFiles(directory=str(HLS_DIR)), name="hls")


if __name__ == "__main__":
    def handle_signal(*_):
        stop_ffmpeg()
        sys.exit(0)

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    print(f"\nBridge HLS rodando em http://localhost:{PORT}")
    print(f"Stream: http://localhost:{PORT}/hls/sala/stream.m3u8\n")
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="info")
