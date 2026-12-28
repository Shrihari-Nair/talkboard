# Decisions

Where the screen and poster boards differ from [the spec](../documentation.md), and why.

## Scope

- **Posters are built now.** The spec leaves them for later. They were asked for together with the screen board and the home page. They use the same engine: another catalog, their own checks and their own export.
- **The milestones were built in one go**, instead of stopping after the first one.
- **The canvas works as before.** Its address moved from `/` to `/canvas`, and it has a Home button in the top bar.
- **Voice is built in.** The spec leaves it out of the first version. It was asked for afterwards, to match the canvas, with typing kept.
- **Not done from milestone 6:** the 50 evaluation prompts, the timing measurements, deployment and a demo recording. No results are claimed for them.

## Layout

- The backend lives in `backend/studio/` and the app in `frontend/studio/`, so that the canvas code stays apart. The spec has them at the top of `backend/` and `frontend/`.
- There are two catalogs, `catalog/ui.json` and `catalog/poster.json`, instead of one `catalog.json`.
- The built app is committed in `frontend/public/studio/`, like the canvas bundles, so that running Talkboard does not need Node.

## Engine

- **Node ids** are letters, digits and `_`, and do not start with a digit. A2UI 1.0 accepts nothing else.
- **A batch has at most 400 operations** and a design at most 600 nodes. Undo may exceed the first limit, to bring back a large part.
- **Undo during a run is refused.** Stop the run first.
- **A template is the starting point** of a design. Undo does not go back past it.
- **"Three or more alike"** in the React export counts only groups with children. A row of three `ListItem`s already is one component used three times.

## Protocols

- **A2UI messages travel as AG-UI `CUSTOM` events** called `view`, right before the `STATE_DELTA` of the same revision. The client draws them only when it accepts that revision.
- **Edits are not shown before the server answers.** The server is on the same computer, so there is no wait to hide, and nothing to roll back.
- **The poster board uses A2UI for its panel only.** The poster itself is SVG made by the server, because the same code then makes the picture on the board and the exported file.

## Posters

- **A grid of 24 by 24 cells** holds in every format, so a design survives a change from print to square.
- **A headline fills its box.** The server knows the letter widths (`catalog/fonts.json`), so it sets text without a browser.
- **Artwork is SVG path data**, checked against a strict pattern. That keeps the model free to draw anything, and nothing else gets into the file.
- **PNG is made in the browser** from the exported SVG, which needs no extra software on the server.

## Model

- The default is `gemini-4-hydrogen`. It was compared once with `gemini-3.8-flash` and `gemini-4-neon` on one screen prompt and one poster prompt. All three gave designs without lint errors. It was the fastest, and its poster was among the better two. That is a quick comparison, not an evaluation.

## Voice

- **The live model edits the design itself**, with the same operations as the chat. It does not pass requests on to a second model: small edits are quicker that way, and screens and posters came out well enough in trial calls.
- **Screens use minimal thinking, posters low.** With minimal thinking, a screen was fine but a poster's drawing was poor.
- **The server fills in `base_rev`**, as the revision Gemini was last told about. Gemini hears about edits by hand within a moment.
- **One assistant at a time.** During a call, typed messages go into the call. A call that is opened in a second window ends the first.
- **Something said while Gemini is building starts a new undo step**, so one undo does not take back both requests.

## Packages

- Python: `ag-ui-protocol`. For tests: `hypothesis`, `jsonpatch`, `jsonschema`, `httpx`.
- Browser: `react`, `@a2ui/react`, `@a2ui/web_core`, `@ag-ui/client`, `@dnd-kit/core`, `fast-json-patch`, `zod`. New packages are pinned to exact versions. The ones Talkboard already used are left as they were, and fixed by the lockfile.
