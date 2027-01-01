# Talkboard

Say what you want, and Talkboard makes it. The home page asks what you need, and there are three boards to choose from:

| Board | For | Address |
| --- | --- | --- |
| **Canvas** | Diagrams and sketches, by voice or by hand | `/canvas` |
| **Screens** | App screens built from real components, by voice, typing or hand, exported as React code | `/ui` |
| **Posters** | Posters with big type and drawn pictures, by voice, typing or hand, exported as PNG or SVG | `/poster` |

## The canvas

A whiteboard you talk to. Gemini Live draws, changes things and walks you through them.

![Talkboard demo: a spoken request becomes an order process diagram, a fraud check is added between checkout and payment, and the delivery box turns red](docs/demo.gif)

*A real call to Gemini, with captions showing what was said. The speaker is a computer-generated voice, and short waits are trimmed.*

### What it does

- **Draws from speech.** Describe a process or a system and get a laid-out diagram with boxes, arrows and zones.
- **Edits by voice.** Add, rename, recolour, move, connect or remove anything on the board. You can interrupt Gemini mid-sentence.
- **Speaks or stays quiet.** Turn off Gemini's voice with the speaker button in the voice bar. It still does what you ask, and its replies appear as captions.
- **Presents it.** Gemini can give a guided tour, moving the camera from box to box as it explains each one, and save the tour as a video.
- **Works by hand too.** All the usual drawing tools are there, and they need no API key.
- **Exports.** PNG, animated SVG, WebM video or JSON.

## Screens and posters

Click **Talk** and say what you need, or type it. You can also start from a template or an empty sheet: there are 10 screen templates, such as a dashboard, a chat and a checkout, and 11 poster templates, such as a concert, a bake sale and a job ad. The design builds up step by step while the assistant works, and you can keep editing meanwhile: if you both change the same thing, your version stays.

- **Talk and type in the same call.** Select a part and say "Make this bigger", or type it. What you say and what Gemini answers also appear in the chat. You can mute the microphone, turn off Gemini's voice, or interrupt it.
- **Many looks.** Screens have 22 themes, each with its own colors, fonts and corners, and 28 components, from tab bars and charts to chat bubbles. Posters have 24 themes, 21 fonts and 10 formats, from print to story and banner. Both can use more than 300 icons.
- **Your brand color.** Pick it in the panel or just say it. Text and buttons stay readable on it. On a screen you can also change the theme's font and corners.
- **Edit everything by hand.** Drag parts around, change any setting in the panel, or use the keyboard. On a poster you can also draw freehand.
- **One undo per request.** Undo takes back everything the assistant did for one request, spoken or typed.
- **Built-in checks.** Talkboard points out text that is hard to read, small buttons, missing labels, overlapping text and more. Many problems have a one-click fix.
- **Not limited to ready-made shapes.** The assistant draws poster artwork as free-form paths, so it can make a lighthouse or a swimmer. There are also more than 40 ready-made shapes and patterns.
- **Clean exports.** Screens become TypeScript React components that need nothing but React. Posters become PNG, also in print size, or SVG with the fonts inside.

Without an API key, everything here works except talking and the chat.

**Built with** Python, FastAPI and the Google Gen AI SDK on the server. The canvas is plain JavaScript; the other two boards use React, [A2UI](https://a2ui.org/) and [AG-UI](https://docs.ag-ui.com/).

## Quick start

You need Python 3.12 or newer, [uv](https://docs.astral.sh/uv/), and a [Gemini API key](https://aistudio.google.com/) with access to `gemini-live-1`.

```sh
git clone https://github.com/Shrihari-Nair/talkboard.git
cd talkboard
cp .env.example .env      # then paste your key after GEMINI_API_KEY=
uv run backend/server.py
```

Open http://127.0.0.1:4188 and choose a board. On the canvas, click **Talk & Sketch** and allow the microphone. On the other two boards, click **Talk**. If the canvas's voice controls are hidden, click **Voice** in the toolbar.

## Things to say on the canvas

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

## Drawing by hand on the canvas

| Tool | Keys | Tool | Keys |
| --- | --- | --- | --- |
| Select | `V` or `1` | Freehand | `P` or `7` |
| Hand (pan) | `H` or `Space` | Text | `T` or `8` |
| Rectangle | `R` or `2` | Sticky note | `N` or `9` |
| Diamond | `D` or `3` | Laser pointer | `K` |
| Ellipse | `O` or `4` | Eraser | `E` or `0` |
| Arrow | `A` or `5` | | |

## Keys on screens and posters

On a Mac, use `Cmd` instead of `Ctrl`.

| Keys | What they do |
| --- | --- |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` or `Ctrl+Y` | Redo |
| `Ctrl+D` | Duplicate the selected part |
| `Delete` or `Backspace` | Remove the selected part |
| `Esc` | Select the part around it |
| Arrow keys on a poster | Move the selected part; with `Shift`, resize it |
| `Up` and `Down` on a screen | Select the previous or next part; with `Alt`, move the selected part up or down |

## Settings

These go in `.env`. Restart the server after changing them.

| Name | Default | What it is |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | Your Gemini key. `GOOGLE_API_KEY` also works. |
| `PORT` | `4188` | The port the app runs on. |
| `EXCALIFLOW_LIVE_MODEL` | `gemini-live-1` | The Gemini Live model for voice calls, on all boards. |
| `STUDIO_MODEL` | `gemini-4-hydrogen` | The Gemini model for typed requests on screens and posters, outside a call. |
| `STUDIO_DATA` | `data` | The folder where screens, posters and uploaded pictures are saved. |

## How the canvas works

The canvas is a voice call with a whiteboard attached. Gemini listens and decides what should change. It never edits the board itself: it calls a tool, and Talkboard's own code makes the change.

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

## How screens and posters work

The model only turns words into operations, such as "add a button here" or "set this color". Everything after that is ordinary, tested code.

```mermaid
flowchart LR
    C["Voice or chat"] --> M["Gemini"] --> O["Batch of operations"]
    H["Dragging, panel, keys"] --> O
    O --> E["Engine<br/>check, apply, log"]
    E --> V["Live board"]
    E --> L["Checks and fixes"]
    E --> X["React, PNG or SVG"]
```

- A design changes in one place only: [`apply_batch()`](backend/studio/engine/ops.py). It applies a whole batch or none of it, and can always take it back.
- The model can only use what is in [`catalog/`](catalog): the components, their settings, colors and sizes. The panel, the checks and the model's instructions are all made from the same files.
- A voice call runs the same conversation loop as the canvas ([`live.py`](backend/studio/live.py) builds on [`agent.py`](backend/agent.py)), with the tools of the chat plus undo and redo. While it is open, typed messages go into the call.
- [`docs/decisions.md`](docs/decisions.md) records the design choices and where they differ from the [spec](documentation.md).

## Privacy and limits

- Your API key stays on the server and is never sent to the browser. `.env` is ignored by git.
- During a call, your voice and the contents of the board are sent to Google. On the canvas, pictures of the board are sent too.
- When you use the chat for a screen or poster, your messages and the text of that design are sent to Google. Uploaded pictures are not.
- Canvas boards are saved in your browser. Screens, posters and uploaded pictures are saved on your computer, in `data/`, which is ignored by git.
- The server is built to run on your own computer. It listens on `127.0.0.1` only, and has no login.
- Calls use your Gemini quota. The server allows up to 20 new calls a minute.
- If the connection to Gemini drops, it tries to reconnect up to three times.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The voice controls are missing | On the canvas, click **Voice** in the toolbar. On the other boards, add a key to `.env` and restart the server. |
| "GEMINI_API_KEY is missing" | Add the key to `.env` and restart the server. |
| "Authentication failed" or the model was not found | Check the key, and that it has access to `gemini-live-1`. |
| "Microphone access was blocked" | Allow the microphone in your browser's site settings, then start the call again. |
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
  studio/             screens and posters
    engine/           documents, operations, undo, checks and export: no network, no model
    llm/              the assistant and what it is told
    adapters/         A2UI and AG-UI messages
    live.py           voice calls about a design
    api.py            the HTTP interface, with storage.py and templates.py
catalog/              the components, colors, fonts and icons a design can use
frontend/             JavaScript: what has to run in the browser
  client/, src/       sound, voice bar, drawing animation, tours, layout
  canvas/             the whiteboard engine and the Talkboard look
  studio/             the React app for screens and posters
  public/             the home page, the canvas page, styles and the built bundles
tests/                backend tests, with those for screens and posters in studio/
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

For the screen and poster boards, after editing `frontend/studio/`:

```sh
cd frontend/studio
npm ci
npm run build
npm test
npm run e2e       # a real browser and no API key; needs Google Chrome
```

After `npm ci`, `uv run pytest` also compiles 27 exported designs with TypeScript and checks messages against the A2UI schemas. Without it, those two checks are skipped.

To change how Gemini behaves on the canvas:

- **Its instructions** are in [`system_prompt.txt`](backend/system_prompt.txt).
- **A new tool** needs a description in [`live_tools.json`](backend/live_tools.json), and a function in [`tools.py`](backend/tools.py) added to `TOOLS`. If it needs something new from the canvas, add that to [`board-ops.mjs`](frontend/client/board-ops.mjs).

## Licence

[Apache 2.0](LICENSE). The bundled fonts are under the SIL Open Font License, and the icons are from [Lucide](https://lucide.dev) (ISC).
