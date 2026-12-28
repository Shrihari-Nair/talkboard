# UI Design Builder: Project Spec

This is the build brief for a coding agent. Read all of it before writing code.

## 1. What we are building

A web app where a user designs mobile UI screens by chatting, dragging and using generated edit panels. Every change becomes a typed operation on a document. The finished design exports to clean React code.

**What sets it apart:** the AI can only use components from a registered catalog, and plain code checks every design against that catalog's rules. Later, teams can register their own React components as the catalog.

**What this project must show:** engineering, not LLM calls. The LLM turns words into operations. Everything after that is deterministic code we write and test.

> **Core test:** with the LLM switched off, a user can still create, edit, undo, lint and export a design.

### In scope for v1

- One document holds one mobile screen
- 12 built-in components
- Editing by chat, drag to reorder, and property panels
- Undo and redo
- UI linter with automatic fixes
- React + TypeScript export
- Live streaming of agent changes

### Not in v1

- Poster mode, voice input, Flutter export
- Importing a team's own components (planned next, see section 13)
- Multiple human users in one document, accounts, billing
- Free positioning by x/y coordinates
- Multi-screen flows or navigation

## 2. Rules for the coding agent

1. Build milestones in order (section 12). Do not start one until the previous one's checks pass.
2. Do not add an LLM call before Milestone 5.
3. No code path may change a document except `apply_batch()` in the engine.
4. Check library APIs against the docs in section 14 before using them. AG-UI and A2UI changed a lot during 2026, and older tutorials show outdated formats.
5. Pin exact dependency versions and commit lockfiles.
6. Write tests alongside each module, not at the end.
7. If this spec conflicts with an official protocol spec, follow the protocol, record it in `docs/decisions.md`, and tell the user.
8. Ask before adding a major dependency, a database server or anything listed as out of scope.

## 3. Architecture

```
 Chat ──► Agent (LLM) ──┐
 Drag ──────────────────┼──► Operation batch
 Panel click ───────────┘          │
                                   ▼
                    validate ► apply ► log ► lint        (engine: no LLM)
                                   │
                    ┌──────────────┼──────────────┐
                    ▼              ▼              ▼
              JSON Patch     A2UI adapter    React exporter
              over AG-UI     ► live canvas   ► .tsx files
```

| Part | Responsibility |
|---|---|
| **Engine** | Document model, operations, undo, linter, exporter. Pure Python, no network or LLM imports |
| **A2UI** | How the design is described to the renderer, plus the property panels |
| **AG-UI** | Agent run lifecycle, chat text, tool activity and document changes made during a run |
| **LLM agent** | Turns user requests into operation batches, and nothing else |

The internal document is the source of truth. A2UI is an output format produced by an adapter, so a protocol change affects only the adapter.

## 4. Tech stack

| Area | Choice |
|---|---|
| Backend | Python 3.12, FastAPI, Pydantic v2 |
| Storage | SQLite |
| AG-UI | `ag-ui-protocol` (Python), `@ag-ui/client` (TypeScript) |
| A2UI | v1.0, with `@a2ui/react` on the frontend |
| Frontend | React, TypeScript, Vite |
| Drag and drop | `dnd-kit` |
| Tests | pytest, Hypothesis, Vitest, Playwright |
| LLM | Behind an `LLMClient` interface. Provider and model come from config |

**Check first:** confirm that the installed `@a2ui/react` version supports A2UI v1.0 and custom catalogs. If it does not, stop and report the options before choosing another renderer.

## 5. Repository layout

```
backend/
  engine/          # pure Python
    model.py       # Document, Node
    catalog.py     # component definitions and validation
    ops.py         # operations, apply_batch, inverses
    history.py     # undo and redo
    lint/          # one file per rule
    export/        # tree -> IR -> React
  adapters/
    a2ui.py        # Document -> A2UI messages
    agui.py        # batches -> AG-UI events
  agent/           # LLM client, tools, prompts
  api/             # FastAPI routes
  storage/
  tests/
frontend/
  src/canvas/      # A2UI renderer, selection, drag
  src/catalog/     # React implementation of each component
  src/panels/  src/chat/  src/store/
catalog/
  catalog.json     # single source of truth for components
evals/
docs/decisions.md
```

## 6. Document model

```python
class Node(BaseModel):
    id: str
    component: str              # must exist in the catalog
    props: dict[str, JsonValue]
    children: list[str] = []    # ordered node ids

class Document(BaseModel):
    id: str
    type: Literal["ui"]         # "poster" may be added later
    catalog_id: str
    theme: str
    rev: int                    # +1 per accepted batch
    nodes: dict[str, Node]      # flat map; the root id is "root"
```

**Invariants, checked after every batch:**

- `root` exists and cannot be deleted or moved
- Every node except `root` has exactly one parent
- No cycles, orphans or references to missing nodes
- Every component and prop is valid under the catalog
- Only container components have children

## 7. Component catalog

`catalog/catalog.json` defines each component's props, types, defaults, allowed values, whether it accepts children, and its lint metadata. Backend validation, the agent's prompt, property panels and the A2UI catalog are all derived from this file. Do not hardcode component names elsewhere, except in the React implementations.

**The 12 components:** `Column`, `Row`, `Card`, `AppBar`, `Text`, `Image`, `Icon`, `Button`, `TextField`, `Checkbox`, `ListItem`, `Divider`

Style props accept **theme tokens only**, such as `spacing: "md"` or `color: "primary"`. Raw pixels and hex values are rejected. Ship two themes, light and dark.

## 8. Operations

```python
AddNode(node, parent_id, index)
DeleteNode(node_id)                       # deletes the subtree
MoveNode(node_id, new_parent_id, index)
SetProp(node_id, key, value)
UnsetProp(node_id, key)
SetTheme(theme)

class OpBatch(BaseModel):
    batch_id: UUID
    base_rev: int                         # revision the author last saw
    actor: Literal["user", "agent", "linter"]
    run_id: str | None = None             # set for agent batches
    ops: list[Op]
```

- **Atomic:** if one operation is invalid, the whole batch is rejected.
- **Idempotent:** resending an accepted `batch_id` returns the original result.
- **Reversible:** applying a batch also produces its inverse.
- **Logged:** store every accepted batch. Replaying the log must rebuild the same document.
- **Clear errors:** return a code, the operation index and a message, because the agent uses these to correct itself.

### Conflicts

The server applies batches to a document one at a time. If `base_rev` is behind the current revision:

| Situation | Result |
|---|---|
| The changes touch different nodes or props | Accept |
| The target node was deleted | Reject with `NODE_NOT_FOUND` |
| The agent sets a prop, or moves or deletes a node, that the user changed after `base_rev` | Reject with `USER_CHANGED`. **The user wins** |
| The user changes something the agent changed | Accept |
| A move would create a cycle | Reject with `CYCLE` |

For a delete, check the whole subtree for user changes.

### Undo and redo

- Undo applies the stored inverse as a **new** batch. History is never rewritten.
- One agent run undoes as one step, however many batches it made.
- If later edits touched the same things, return `UNDO_CONFLICT` rather than overwrite them.
- A new edit clears the redo stack.

## 9. API and streaming

| Endpoint | Purpose |
|---|---|
| `POST /documents` | Create a document |
| `GET /documents/{id}` | Get the current document |
| `POST /documents/{id}/ops` | Submit a user batch. Returns the new revision and JSON Patch |
| `POST /documents/{id}/undo` and `/redo` | Undo or redo |
| `GET /documents/{id}/lint` | Get lint results |
| `POST /documents/{id}/export` | Get React files |
| `POST /agent` | AG-UI endpoint: accepts `RunAgentInput`, streams events |

An AG-UI stream lasts only as long as an agent run, so **user edits go through `/ops`** and work with no run active.

**During a run:**

1. Send `RUN_STARTED`, then `STATE_SNAPSHOT` with the current document.
2. For each accepted batch, including user batches made during the run, send a `STATE_DELTA` containing JSON Patch (RFC 6902).
3. Send text and tool call events as they happen.
4. End with `RUN_FINISHED` or `RUN_ERROR`.

**Client revision rule:** every patch also updates `/rev`. The client applies a patch only if it is exactly one revision ahead, ignores revisions it already has, and refetches the document if there is a gap. This stops a user edit from being applied twice when it arrives through both `/ops` and the stream.

The frontend may show user edits immediately, but must roll them back if the server rejects them.

## 10. A2UI usage

**Canvas:** `adapters/a2ui.py` converts the document to A2UI v1.0 messages for a surface called `canvas`, using our custom catalog. Send only changed components after the first render. Validate all output against the official v1.0 schemas in tests.

**Panels:** a second surface called `panel` shows controls for the current situation:

- A node is selected: controls for its props, generated from the catalog **without an LLM**
- The linter finds a problem: a card with fixes to click
- The user asks for options: two or three choices composed by the agent

Every panel action becomes an operation batch. Panels never change the document directly.

**Known differences from older versions:** v1.0 uses `"version": "1.0"`, writes data bindings as `@path` and function calls as `@call`, and can include initial components inside `createSurface`. Examples showing v0.8 or v0.9 formats are out of date.

## 11. Agent, linter and exporter

### Agent

| Tool | Purpose |
|---|---|
| `get_document()` | Read the current tree and revision |
| `apply_ops(base_rev, ops)` | Submit a batch |
| `lint()` | Get current problems |
| `show_options(options)` | Show choices in the panel |

- Give it the catalog, theme tokens, current document and selected node ID, so "make this bigger" resolves correctly.
- Prefer small batches, so the design visibly builds up.
- On rejection, return the error and let it retry. Allow at most 3 consecutive rejected batches and 20 tool calls per run.
- For targeted edits, change only what was asked. Do not rebuild the screen.
- If it cannot finish, keep the valid work and tell the user what is missing.

### Linter

Each rule is a pure function that returns the node ID, severity, message and an optional fix as an operation batch.

| Rule | Check | Auto-fix |
|---|---|---|
| `contrast` | Text contrast is at least 4.5:1, or 3:1 for large text | Nearest passing token |
| `touch-target` | Interactive components are at least 44 px high | Larger size token |
| `missing-label` | Inputs, icon buttons and images have accessible labels | No |
| `spacing` | Sibling groups use consistent spacing | Most common token |
| `primary-action` | A screen has at most one primary button | No |
| `empty-container` | Containers have children | Delete the node |

Applying a fix must never create a new error-level problem.

### React exporter

Build it in stages: `Document → validated tree → intermediate representation → TSX → formatter`.

- Output must pass `tsc --strict` and contain no editor code or node IDs.
- The same document always gives byte-identical output.
- Extract repeated sibling structures into a component when there are three or more.
- Escape all user text. Allow only `https:` image URLs. Never place user text where it could run as code.

## 12. Milestones

**M1: Engine.** Document model, catalog, operations, history.
- Property tests: random valid batches never break an invariant
- Applying a batch and then its inverse restores the same content
- Replaying the log rebuilds the document
- Every row in the conflict table has a test

**M2: Linter and exporter.**
- Every rule has passing, failing and fixed examples
- 20 sample documents export, compile under `tsc --strict` and match saved snapshots

**M3: API and canvas.** Storage, endpoints, A2UI adapter, renderer, selection, drag to reorder, undo.
- A user can build a login screen without any LLM
- Adapter output validates against the A2UI v1.0 schemas
- Reloading the page restores the design

**M4: Panels.** Property controls and lint fix cards.
- Every prop of all 12 components is editable from a panel
- The core test in section 1 passes end to end in Playwright

**M5: Agent and AG-UI.** Agent tools, streaming, chat.
- "A login screen with Google sign-in and a forgot password link" builds up live
- "Make the button bigger" changes only that button
- A user edit made during a run is kept
- One undo reverts the whole run
- Automated tests use a fake `LLMClient` with scripted responses

**M6: Evals and demo.** Run the evals, write the README, deploy, and record a 60-second demo.

## 13. Evals and later work

Write 50 prompts in `evals/`: 25 new screens and 25 targeted edits. Report real measured results in the README, and never estimated ones:

- Percentage of batches valid on the first try, and after retries
- Percentage of targeted edits that changed only the intended nodes
- Lint problems before and after auto-fix
- p50 and p95 time to apply a batch, for documents with 10, 100 and 500 nodes
- p50 and p95 time from prompt to first visible component
- Percentage of exports that compile

**After v1, in this order:**

1. **Bring your own components:** read a team's React components and TypeScript prop types, then generate a catalog. This is the main differentiator.
2. **Flutter export** from the same intermediate representation.
3. **Poster mode:** a new document type with constraint-based layout, its own lint rules and image export.

Do not build abstractions for these now. The document `type`, the data-driven catalog and the exporter's intermediate representation are enough preparation.

## 14. References

**A2UI**
- v1.0 specification: https://a2ui.org/specification/v1.0-a2ui/
- Changes from v0.9 to v1.0: https://github.com/a2ui-project/a2ui/blob/main/specification/v1_0/docs/evolution_guide.md
- Quickstart: https://a2ui.org/quickstart/
- Repository: https://github.com/a2ui-project/a2ui

**AG-UI**
- Documentation index: https://docs.ag-ui.com/llms.txt
- Events: https://docs.ag-ui.com/concepts/events.md
- State management: https://docs.ag-ui.com/concepts/state.md
- Python events: https://docs.ag-ui.com/sdk/python/core/events.md
- JavaScript client: https://docs.ag-ui.com/sdk/js/client/overview.md

## 15. Start here

1. Read sections 1, 2, 6 and 8 again.
2. Reply with a short plan for M1 and any questions that block it.
3. Build M1 only, run its tests, and report the results before starting M2.