# Talkboard

Talk, and Gemini Live draws it on a whiteboard. This is a Python-backend port of
[ExcaliFlow Live](https://github.com/Shubhamsaboo/awesome-llm-apps/tree/main/voice_ai_agents/excaliflow_live) (Apache-2.0, see `LICENSE`).

## Run

```sh
cp .env.example .env      # paste GEMINI_API_KEY (from https://aistudio.google.com/, with gemini-live-1 access)
uv run backend/server.py
```

Open http://127.0.0.1:4188 and click **Talk & Sketch**. If the voice controls are hidden, click **Voice** in the toolbar.
Drawing by hand works without a key. Restart the server after changing `.env`.

Try: "Draw a client connected to an API and a database", "Put Redis between the API and the database", "Walk me through it".

## Layout

`backend/`, Python, the agent:

- `server.py`: serves the app and opens one agent per voice call (WebSocket `/ws/live`).
- `agent.py`: the conversation loop. Sound goes browser -> here -> Gemini and back; your key never leaves the server.
- `tools.py`: runs the five tools Gemini can call. `live_tools.json` describes them to Gemini.
- `diagram.py`: builds and edits diagrams. `tour.py`: plans walkthroughs.
- `prompts.py`, `system_prompt.txt`: what Gemini is told.

`frontend/`, JavaScript, what has to sit at the screen:

- `client/`, `src/`: microphone and speaker, the voice bar, drawing animation, walkthrough camera and film, and the layout and arrow paths that drawing by hand uses too. `client/board-ops.mjs` lists what the agent can ask of the canvas.
- `canvas/index.html`: the ExcaliFlow whiteboard engine, with small layout and palette edits. `canvas/inject.html`: the Talkboard look, added when the page is served.
- `public/`: the page itself, its styles, and the bundles built from `client/` and `src/` (`public/dist/`).

`tests/`: tests for the backend.

## Develop

```sh
uv run pytest
cd frontend && npm install && npm run build   # only after editing client/ or src/
```
