# Talkboard

A whiteboard you talk to. Say what you want, and Gemini Live draws it, changes it and walks you through it.

![Talkboard demo: a spoken request becomes an order process diagram, a fraud check is added between checkout and payment, and the delivery box turns red](docs/demo.gif)

*A real call to Gemini, with captions showing what was said. The speaker is a computer-generated voice, and short waits are trimmed.*

## What it does

- **Draws from speech.** Describe a process or a system and get a laid-out diagram with boxes, arrows and zones.
- **Edits by voice.** Add, rename, recolour, move, connect or remove anything on the board. You can interrupt Gemini mid-sentence.
- **Presents it.** Gemini can give a guided tour, moving the camera from box to box as it explains each one, and save the tour as a video.
- **Works by hand too.** All the usual drawing tools are there, and they need no API key.
- **Exports.** PNG, animated SVG, WebM video or JSON.

## Quick start

You need Python 3.12 or newer, [uv](https://docs.astral.sh/uv/), and a [Gemini API key](https://aistudio.google.com/) with access to `gemini-live-1`.

```sh
git clone https://github.com/Shrihari-Nair/talkboard.git
cd talkboard
cp .env.example .env      # then paste your key after GEMINI_API_KEY=
uv run backend/server.py
```

Open http://127.0.0.1:4188, click **Talk & Sketch** and allow the microphone. If the voice controls are hidden, click **Voice** in the toolbar.

## Things to say

| To | Say |
| --- | --- |
| Start a diagram | "Map our order process: customer, checkout, payment, warehouse, delivery." |
| Add a step | "Add a fraud check between checkout and payment." |
| Highlight something | "Make delivery red. That's our bottleneck." |
| Group boxes | "Group API and DB into a Backend zone." |
| Show the flow | "Pulse from Client." |
| Present it | "Walk me through it." Then: "Save that as a video." |
| Change the board | "Switch to dark mode." "Tidy." "Undo." |
| Export | "Export PNG." |

You can also select a box and say "Make this red".

## Drawing by hand

| Tool | Keys | Tool | Keys |
| --- | --- | --- | --- |
| Select | `V` or `1` | Freehand | `P` or `7` |
| Hand (pan) | `H` or `Space` | Text | `T` or `8` |
| Rectangle | `R` or `2` | Sticky note | `N` or `9` |
| Diamond | `D` or `3` | Laser pointer | `K` |
| Ellipse | `O` or `4` | Eraser | `E` or `0` |
| Arrow | `A` or `5` | | |

## Settings

These go in `.env`. Restart the server after changing them.

| Name | Default | What it is |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Your Gemini key. `GOOGLE_API_KEY` also works. |
| `PORT` | `4188` | The port the app runs on. |
| `EXCALIFLOW_LIVE_MODEL` | `gemini-live-1` | The Gemini Live model to use. |

## How it works

```mermaid
flowchart LR
    B["Browser<br/>microphone, speaker, canvas"] <-->|"WebSocket /ws/live"| P["Python server<br/>conversation loop and tools"]
    P <-->|"Gemini Live API"| G["Gemini Live"]
```

1. The browser sends your voice to the Python server, which passes it on to Gemini.
2. Gemini answers with speech, and calls a tool when the board should change.
3. Python runs the tool: it reads the board, works out the change, and tells the canvas what to draw.

Gemini has five tools:

| Tool | What it does |
| --- | --- |
| `sketch_diagram` | Draws a new diagram and lays it out |
| `update_diagram` | Edits what is on the board |
| `control_canvas` | Changes theme, zoom and animation; tidies, undoes, clears and exports |
| `pulse_flow` | Sends an animated pulse along the arrows |
| `walk_through` | Gives the guided tour |

## Privacy and limits

- Your API key stays on the server and is never sent to the browser. `.env` is ignored by git.
- During a call, your voice and the board details Gemini needs are sent to Google. Boards are saved in your browser.
- The server is built to run on your own computer. It listens on `127.0.0.1` only, and has no login.
- It allows up to 20 new calls a minute. If the connection drops, it tries to reconnect up to three times.

## Project layout

```
backend/              Python: the server and the voice agent
  server.py           serves the app and opens one agent per call
  agent.py            the conversation loop between browser and Gemini
  tools.py            runs the five tools
  live_tools.json     describes the tools to Gemini
  diagram.py          builds and edits diagrams
  tour.py             plans the guided tours
  prompts.py          what Gemini is told, with system_prompt.txt
frontend/             JavaScript: what has to run in the browser
  client/, src/       sound, voice bar, drawing animation, tours, layout
  canvas/             the whiteboard engine and the Talkboard look
  public/             the page, its styles and the built bundles
tests/                backend tests
```

## Develop

```sh
uv run pytest
```

The built browser code is included, so you only need Node after editing `frontend/client/` or `frontend/src/`:

```sh
cd frontend
npm install
npm run build
```

## Licence

[Apache 2.0](LICENSE)
