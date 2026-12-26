# Talkboard

A whiteboard you talk to. Say what you want, and Gemini Live draws it, changes it and walks you through it.

![Talkboard demo: a spoken request becomes an order process diagram, a fraud check is added between checkout and payment, and the delivery box turns red](docs/demo.gif)

*A real call to Gemini, with captions showing what was said. The speaker is a computer-generated voice, and short waits are trimmed.*

## What it does

- **Draws from speech.** Describe a process or a system and get a laid-out diagram with boxes, arrows and zones.
- **Edits by voice.** Add, rename, recolour, move, connect or remove anything on the board. You can interrupt Gemini mid-sentence.
- **Speaks or stays quiet.** Turn off Gemini's voice with the speaker button in the voice bar. It still does what you ask, and its replies appear as captions.
- **Presents it.** Gemini can give a guided tour, moving the camera from box to box as it explains each one, and save the tour as a video.
- **Works by hand too.** All the usual drawing tools are there, and they need no API key.
- **Exports.** PNG, animated SVG, WebM video or JSON.

**Built with** Python, FastAPI and the Google Gen AI SDK on the server, and plain JavaScript in the browser.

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

Talkboard is a voice call with a whiteboard attached. Gemini listens and decides what should change. It never edits the board itself: it calls a tool, and Talkboard's own code makes the change.

```mermaid
flowchart LR
    B["Browser<br/>microphone, speaker, canvas"] <-->|"WebSocket /ws/live"| P["Python server<br/>conversation loop and tools"]
    P <-->|"Gemini Live API"| G["Gemini Live"]
```

### One request, from voice to drawing

```mermaid
sequenceDiagram
    actor You
    participant B as Browser
    participant P as Python
    participant G as Gemini Live
    You->>B: "Add a fraud check between checkout and payment"
    B->>P: sound, in 40 ms pieces
    P->>G: the same sound
    G->>P: call update_diagram
    P->>B: what is on the board?
    B-->>P: boxes and arrows
    P->>B: apply the change
    B-->>You: the board animates
    P->>G: result and the new board
    G->>P: spoken reply
    P->>B: sound
    B-->>You: Gemini's voice
```

Gemini gets the result of every tool call, including errors. That lets it tell you what changed, or that there is no box with that name.

### The conversation loop

Three loops in [`agent.py`](backend/agent.py) run at the same time, so Gemini can still hear you while it draws or speaks:

| Loop | What it does |
| --- | --- |
| `listen()` | Takes everything from the browser: your voice goes to Gemini, the canvas's answers go to the tools |
| `converse()` | Takes everything from Gemini: its voice goes to the browser, tool calls go into a queue |
| `work()` | Runs the queued tool calls one at a time and sends Gemini the results |

- **Interrupting:** when you talk over Gemini, the browser drops any speech it has not played yet.
- **Knowing the board:** when you edit by hand or select something, Python sends Gemini a silent note. That is how "make this red" works.
- **Dropped connections:** Python rejoins the same conversation, so Gemini keeps the context.

### The tools

| Tool | What it does |
| --- | --- |
| `sketch_diagram` | Draws a new diagram and lays it out |
| `update_diagram` | Edits what is on the board |
| `control_canvas` | Changes theme, zoom and animation; tidies, undoes, clears and exports |
| `pulse_flow` | Sends an animated pulse along the arrows |
| `walk_through` | Gives the guided tour |

Python decides which boxes and arrows change. The browser works out automatic layout and arrow paths, with the same code that drawing by hand uses.

## Privacy and limits

- Your API key stays on the server and is never sent to the browser. `.env` is ignored by git.
- During a call, your voice, the contents of the board and pictures of it are sent to Google.
- Boards are saved in your browser, not on the server.
- The server is built to run on your own computer. It listens on `127.0.0.1` only, and has no login.
- Calls use your Gemini quota. The server allows up to 20 new calls a minute.
- If the connection to Gemini drops, it tries to reconnect up to three times.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The voice controls are missing | Click **Voice** in the toolbar. |
| "GEMINI_API_KEY is missing" | Add the key to `.env` and restart the server. |
| "Authentication failed" or the model was not found | Check the key, and that it has access to `gemini-live-1`. |
| "Microphone access was blocked" | Allow the microphone in your browser's site settings, then click **Talk & Sketch** again. |
| The microphone does not work at another address | Use `http://127.0.0.1:4188` or `http://localhost:4188`. The app does not run on a network address. |
| "Gemini API quota reached" | Wait a moment and try again. |
| "No answer from the Talkboard server" | Check that `uv run backend/server.py` is still running. |
| Gemini seems to hear itself | Use headphones, or turn off its voice with the speaker button. |
| You cannot hear Gemini | Check that the speaker button in the voice bar is not red. |
| Port 4188 is taken | Set another `PORT` in `.env`. |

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

Run the backend tests. They use a stand-in for Gemini, so they need no API key:

```sh
uv run pytest
```

Restart the server after changing anything in `backend/`.

The built browser code is included, so you only need Node after editing `frontend/client/` or `frontend/src/`:

```sh
cd frontend
npm install
npm run build
```

To change how Gemini behaves:

- **Its instructions** are in [`system_prompt.txt`](backend/system_prompt.txt).
- **A new tool** needs a description in [`live_tools.json`](backend/live_tools.json), and a function in [`tools.py`](backend/tools.py) added to `TOOLS`. If it needs something new from the canvas, add that to [`board-ops.mjs`](frontend/client/board-ops.mjs).

## Licence

[Apache 2.0](LICENSE)
