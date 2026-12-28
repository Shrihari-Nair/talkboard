"""Talkboard: serves the whiteboard, and connects each voice call to an agent (agent.py)."""

import logging
import os
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.websockets import WebSocketDisconnect

from agent import Agent, api_key, live_model
from studio.api import create_router, new_store
from studio.live import StudioAgent

BACKEND = Path(__file__).parent
FRONTEND = BACKEND.parent / "frontend"
load_dotenv(BACKEND.parent / ".env")

PORT = int(os.getenv("PORT") or 4188)
CANVAS = FRONTEND / "canvas" / "index.html"
CANVAS_INJECT = FRONTEND / "canvas" / "inject.html"
BRIDGE_TAGS = '<script src="/dist/canvas-router.bundle.js"></script>\n<script src="/canvas-bridge.js"></script>\n'
MAX_MESSAGE_BYTES = 8 * 1024 * 1024  # a whole board as JSON, or one picture of it
RATE_WINDOW_S = 60
RATE_MAX_CALLS = 20
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}

# Read once at start. If one changes, the browser tells the user to restart.
STARTED_AT = time.time()
LOADED_ONCE = [*BACKEND.glob("*.py"), BACKEND / "live_tools.json", BACKEND / "system_prompt.txt"]

log = logging.getLogger("uvicorn.error")
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

# ponytail: in-process state, so run a single worker; move to a shared store to scale out.
call_times: deque[float] = deque()


def is_local_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
        return parts.scheme in ("http", "https") and parts.hostname in LOCAL_HOSTS
    except ValueError:
        return False


@app.middleware("http")
async def guard(request: Request, call_next):
    host = request.headers.get("host")
    if host and not is_local_url(f"http://{host}"):  # blocks DNS rebinding
        response = JSONResponse({"error": "Forbidden host"}, 403)
    else:
        try:
            response = await call_next(request)
        except Exception as err:
            log.exception("%s %s failed", request.method, request.url.path)
            response = JSONResponse({"error": str(err) or "Internal server error"}, 500)
    is_page = response.headers.get("content-type", "").startswith(("text/html", "application/json"))
    response.headers["Cache-Control"] = "no-store" if is_page else "no-cache"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = "frame-ancestors 'self'"
    return response


@app.exception_handler(StarletteHTTPException)
async def http_error(_request, err):
    return JSONResponse({"error": err.detail}, err.status_code)  # the browser client reads "error"


@app.get("/api/health")
def health():
    return {"ok": True, "hasApiKey": bool(api_key()), "excaliflowFound": CANVAS.exists(), "port": PORT}


@app.get("/api/config")
def config():
    return {
        "hasApiKey": bool(api_key()),
        "excaliflowFound": CANVAS.exists(),
        "model": live_model(),
        "restartNeeded": any(f.exists() and f.stat().st_mtime > STARTED_AT for f in LOADED_ONCE),
    }


def too_many_calls() -> bool:
    now = time.monotonic()
    while call_times and now - call_times[0] > RATE_WINDOW_S:
        call_times.popleft()
    if len(call_times) >= RATE_MAX_CALLS:
        return True
    call_times.append(now)
    return False


async def take_call(socket: WebSocket, make_agent):
    """One voice call. It spends the user's key, so only our own page may open it."""
    host, origin = socket.headers.get("host", ""), socket.headers.get("origin")
    if not is_local_url(f"http://{host}") or (origin and urlsplit(origin).netloc != host):
        await socket.close()  # before accept: the browser sees a 403
        return
    await socket.accept()
    try:
        if too_many_calls():
            await socket.send_json({"type": "error", "message": "Too many calls in a short time. Wait a minute and try again."})
        elif agent := make_agent():
            await agent.run()
        else:
            await socket.send_json({"type": "error", "message": "This design does not exist (any more)"})
        await socket.close()
    except (RuntimeError, WebSocketDisconnect, TimeoutError):
        pass  # the page is already gone, or never said a word


@app.websocket("/ws/live")
async def live(socket: WebSocket):
    await take_call(socket, lambda: Agent(socket))


@app.websocket("/ws/studio/{id}")
async def studio_live(socket: WebSocket, id: str):
    def make_agent():
        board = new_store().board(id)
        return board and StudioAgent(socket, board)

    await take_call(socket, make_agent)


def inject_before_last(html: str, tag: str, snippet: str) -> str:
    head, found, tail = html.rpartition(tag)
    if not found:
        raise RuntimeError(f"{tag} not found in {CANVAS}")
    return head + snippet + found + tail


@app.get("/canvas.html")
def canvas():
    if not CANVAS.exists():
        raise HTTPException(404, "frontend/canvas/index.html not found")
    html = inject_before_last(CANVAS.read_text("utf-8"), "</head>", CANVAS_INJECT.read_text("utf-8"))
    return HTMLResponse(inject_before_last(html, "</body>", BRIDGE_TAGS))


PAGES = {"/": "home.html", "/canvas": "index.html", "/ui": "studio/index.html", "/poster": "studio/index.html"}


@app.get("/")
@app.get("/canvas")
@app.get("/ui")
@app.get("/poster")
def page(request: Request):
    return FileResponse(FRONTEND / "public" / PAGES[request.url.path])


app.include_router(create_router(api_key))
app.mount("/", StaticFiles(directory=FRONTEND / "public", html=True))

if __name__ == "__main__":
    print(f"\n  Talkboard: http://127.0.0.1:{PORT}")
    print(f"  Voice:     {'configured' if api_key() else 'off (add GEMINI_API_KEY to .env)'}\n")
    uvicorn.run(app, host="127.0.0.1", port=PORT, ws_max_size=MAX_MESSAGE_BYTES)
