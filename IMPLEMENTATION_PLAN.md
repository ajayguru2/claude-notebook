# Claude Notebook — Implementation Plan

**Version:** 1.0
**Date:** 2026-03-17

---

## 1. Product Summary

Claude Notebook is a two-component system:

- **iPad App** (SwiftUI) — An Apple Pencil-first infinite canvas (scratchpad) with an interactive repo graph. The scratchpad is the backbone of all interaction.
- **Mac Relay Server** (Node.js/TypeScript) — Manages Claude Code CLI instances, serves the repo graph, and bridges communication over the local network via WebSocket.

```
┌─────────────────────────────────────────────────────────────┐
│                       LOCAL NETWORK                          │
│                                                              │
│  ┌─────────────────────┐    WebSocket     ┌──────────────┐  │
│  │   Mac Relay Server   │◄═══════════════►│   iPad App    │  │
│  │                      │   (Bonjour)      │              │  │
│  │  ┌────┐┌────┐┌────┐ │                  │  PencilKit   │  │
│  │  │CC1 ││CC2 ││CC3 │ │                  │  RepoGraph   │  │
│  │  └──┬─┘└──┬─┘└──┬─┘ │                  │  SwiftUI     │  │
│  │     └─────┴─────┘    │                  └──────────────┘  │
│  │   File System / Git  │                                    │
│  └─────────────────────┘                                    │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. Core Architecture Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Mac server runtime | Node.js + TypeScript | Claude Code is Node-based; `child_process` is native; `ws` is battle-tested |
| Claude Code integration | `--input-format stream-json --output-format stream-json` | Bidirectional streaming, supports multimodal (images), session resume |
| iPad graph rendering | SwiftUI `Canvas` API + Fruchterman-Reingold layout | No heavy dependency; SwiftUI native; performant for ~10k nodes |
| iPad drawing | PencilKit | Apple's native framework; pressure, tilt, Pencil Pro squeeze support |
| Communication | WebSocket on port 9160 | Full-duplex streaming; Bonjour/mDNS discovery |
| State management (iPad) | `@Observable` ViewModels + SwiftData persistence | Modern SwiftUI pattern; local persistence for offline canvas state |
| Input separation | Pencil = create, Finger = navigate | Eliminates ambiguity; matches iPadOS conventions |

---

## 3. Phase Breakdown

### Phase 1: Foundation (Weeks 1–3)
**Goal:** Text-only pipeline working end-to-end — type on iPad, get Claude Code responses streamed back.

### Phase 2: Canvas & Graph (Weeks 4–7)
**Goal:** PencilKit drawing, image sending, repo graph visualization, context scoping.

### Phase 3: Full Experience (Weeks 8–12)
**Goal:** Multi-instance, diff review workflow, git integration, polish.

---

## 4. Phase 1 — Foundation

### 4.1 Mac Relay Server

#### 4.1.1 Project Setup
```
mac-server/
  package.json
  tsconfig.json
  src/
    index.ts                  # Entry point, CLI arg parsing
    server/
      WebSocketServer.ts      # ws server setup, connection handling
      MessageRouter.ts        # Route inbound messages to handlers
    claude/
      InstanceManager.ts      # Spawn, manage, kill Claude Code processes
      ClaudeInstance.ts        # Single instance wrapper
      StdinWriter.ts          # Line-buffered JSON writer to stdin
      StdoutParser.ts         # NDJSON parser for stdout
      StreamTranslator.ts     # Convert CC events → WebSocket messages
    protocol/
      types.ts                # All message type definitions
      schema.ts               # Runtime validation (zod)
```

#### 4.1.2 Claude Code Spawning
Each instance is a child process:
```bash
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --verbose \
  --include-partial-messages \
  --session-id <uuid>
```

**stdin protocol** (send messages):
```json
{"type":"user","message":{"role":"user","content":"Refactor the auth module"}}
```

**stdout parsing** (receive events):
- `system/init` → instance ready
- `stream_event/content_block_delta` → token-by-token streaming
- `result/success` → turn complete with cost/usage

#### 4.1.3 WebSocket Protocol (Phase 1 messages)

| Message | Direction | Purpose |
|---------|-----------|---------|
| `launch_instance` | iPad → Mac | Spawn a Claude Code instance with cwd |
| `instance_launched` | Mac → iPad | Confirm with instanceId, sessionId |
| `kill_instance` | iPad → Mac | SIGTERM the process |
| `instance_killed` | Mac → iPad | Confirm with final cost |
| `send_prompt` | iPad → Mac | Text-only prompt to an instance |
| `stream_delta` | Mac → iPad | Token-by-token streaming text |
| `stream_tool_use` | Mac → iPad | Claude Code is using a tool (Edit, Bash, etc.) |
| `turn_complete` | Mac → iPad | Response finished, includes cost |
| `instance_status` | Mac → iPad | State change (idle/busy/error) |
| `error` | Mac → iPad | Error with instanceId and message |

**Message envelope:**
```json
{
  "type": "<message_type>",
  "requestId": "<uuid>",
  "seq": 42,
  "timestamp": 1710700000000,
  "payload": { ... }
}
```

#### 4.1.4 Implementation Steps

1. **Scaffold project** — `npm init`, tsconfig, install deps (`ws`, `zod`, `uuid`)
2. **Protocol types** — Define all message types in `types.ts`, validate with zod
3. **ClaudeInstance** — Wrapper around `child_process.spawn`; handles stdin writes, stdout NDJSON parsing, lifecycle (start/kill/resume)
4. **InstanceManager** — Map of instanceId → ClaudeInstance; launch/kill/getStatus methods
5. **StreamTranslator** — Convert Claude Code stdout events into WebSocket `stream_delta` / `stream_tool_use` / `turn_complete` messages
6. **WebSocketServer** — Accept connections on port 9160; route messages via MessageRouter
7. **MessageRouter** — Dispatch inbound messages to InstanceManager methods
8. **End-to-end test** — Connect via `wscat`, launch instance, send prompt, verify streaming response

### 4.2 iPad App — Minimal Shell

#### 4.2.1 Project Setup
```
ClaudeNotebook/
  ClaudeNotebook.xcodeproj
  ClaudeNotebook/
    App/
      ClaudeNotebookApp.swift       # @main entry
      AppState.swift                # Root observable state
    Views/
      ContentView.swift             # Split view container
      InstanceCardView.swift        # Single Claude instance card
      InstanceInputView.swift       # Text input + send button
      ResponseStreamView.swift      # Streaming response display
      ConnectionView.swift          # Server connect screen
    Services/
      WebSocketService.swift        # URLSessionWebSocketTask client
      MessageCodec.swift            # Encode/decode protocol messages
    Models/
      ClaudeInstance.swift           # Instance data model
      Message.swift                 # Chat message model
      ProtocolTypes.swift           # Mirror of server protocol types
```

#### 4.2.2 Implementation Steps

1. **Xcode project** — Create iPad-only SwiftUI app targeting iOS 17+
2. **Protocol types** — Swift structs mirroring server protocol (Codable)
3. **WebSocketService** — Connect to `ws://<ip>:9160/ws`, send/receive JSON, handle reconnection
4. **ConnectionView** — Manual IP entry (Bonjour comes in Phase 2); connect button; status indicator
5. **AppState** — Observable object holding connection state, list of instances, active instance
6. **ContentView** — Simple single-pane layout (no graph yet); list of instance cards
7. **InstanceCardView** — Shows instance status, scrollable conversation history, text input field
8. **InstanceInputView** — Text field + Send button; calls `WebSocketService.send(sendPrompt:)`
9. **ResponseStreamView** — Renders streaming text from `stream_delta` messages; handles code blocks with basic syntax highlighting
10. **Instance lifecycle** — Launch button creates instance, kill button tears it down

#### 4.2.3 Phase 1 UI (Simplified)

```
┌──────────────────────────────────────┐
│  Claude Notebook    [Connected ●]    │
├──────────────────────────────────────┤
│                                      │
│  ┌════════════════════════════════┐  │
│  │ [●] Instance #1    ~/myproject │  │
│  │────────────────────────────────│  │
│  │ USER: fix the hover bug       │  │
│  │                                │  │
│  │ CLAUDE: I'll look at the CSS  │  │
│  │ file and fix the transition...│  │
│  │                                │  │
│  │ [Tool: Edit Button.css]       │  │
│  │                                │  │
│  │ Done. Added transition prop.  │  │
│  │────────────────────────────────│  │
│  │ [Type a message...    ] [Send]│  │
│  └════════════════════════════════┘  │
│                                      │
│  [+ New Instance]                    │
│                                      │
└──────────────────────────────────────┘
```

### 4.3 Phase 1 Milestone Checklist

- [ ] Mac server starts, listens on port 9160
- [ ] iPad connects to Mac server via WebSocket (manual IP)
- [ ] iPad can launch a Claude Code instance (specify working directory)
- [ ] iPad sends text prompt → Mac pipes to Claude Code stdin
- [ ] Claude Code response streams back token-by-token to iPad
- [ ] Tool use events (Edit, Bash, Read) are displayed on iPad
- [ ] Turn completion shows cost/usage
- [ ] Multiple turns work (conversation context maintained)
- [ ] iPad can kill an instance
- [ ] Session resume works after instance crash

---

## 5. Phase 2 — Canvas & Graph

### 5.1 Scratchpad Canvas

#### 5.1.1 Canvas Architecture
Replace the simple list UI with the infinite canvas:

```
Views/
  Canvas/
    ScratchpadView.swift          # Infinite canvas container (zoom/pan)
    CanvasObjectView.swift        # Base protocol for all canvas objects
    InkLayerView.swift            # PencilKit drawing layer
    InstanceCardCanvasView.swift  # Claude instance as a canvas object
    TextBlockView.swift           # Typed text block on canvas
    ConnectorView.swift           # Lines between objects
    ToolbarView.swift             # Floating tool rail
    MinimapView.swift             # Bird's-eye canvas overview
  Models/
    CanvasState.swift             # All objects, positions, zoom level
    CanvasObject.swift            # Base: position, size, layer, type
    InkStroke.swift               # PencilKit stroke data
```

#### 5.1.2 Key Canvas Features

**PencilKit Integration:**
- `PKCanvasView` as the ink layer overlaid on the SwiftUI canvas
- Pencil = draw/create, Finger = pan/zoom (hard separation)
- Pencil double-tap toggles pen/lasso
- Pencil Pro squeeze opens radial tool picker

**Canvas Objects:**
- Instance cards (movable, resizable, collapsible)
- Text blocks (tap T tool, tap canvas to place)
- Ink strokes (freehand drawing)
- Connectors (lines between objects showing thread chains)

**Navigation:**
- Two-finger pinch to zoom (10%–400%)
- One-finger drag to pan
- Minimap in bottom-right when zoomed in
- Double-tap two fingers to zoom-to-fit

**Lasso → Send Flow:**
1. Switch to lasso tool (or Pencil double-tap)
2. Draw circle around content (ink, text, instance response)
3. Context bar appears: `[Send to Claude] [Instance ▾] [+ Context] [✕]`
4. Tap Send → content assembled and dispatched

#### 5.1.3 Spatial Conversations
Responses place adjacent to prompts, connected by directional lines:
```
┌──────────┐         ╔══════════════╗
│ prompt   │────────►║ response     ║
└──────────┘         ╚══════════════╝
```
Branching: select mid-chain response → send new prompt → creates a fork.

### 5.2 Multimodal Support

#### 5.2.1 Image Sending
- Lasso-select canvas region → export as PNG (max 1024px edge)
- User chooses: "Recognize as text" or "Send as image"
- Image sent to Mac server as base64
- Mac server writes to Claude Code stdin as image content block:
```json
{"type":"user","message":{"role":"user","content":[
  {"type":"text","text":"Implement this architecture:"},
  {"type":"image","source":{"type":"base64","media_type":"image/png","data":"..."}}
]}}
```

#### 5.2.2 New Protocol Messages

| Message | Direction | Purpose |
|---------|-----------|---------|
| `send_multimodal` | iPad → Mac | Text + image(s) to an instance |
| `upload_image` | iPad → Mac | Pre-upload large image, get imageId back |

### 5.3 Repo Graph

#### 5.3.1 Mac Server Additions
```
mac-server/src/
  repo/
    RepoScanner.ts        # Recursive readdir, respects .gitignore
    FileWatcher.ts         # chokidar watcher
    GitIntegration.ts      # git status, branch, diff
    GraphBuilder.ts        # Build RepoGraph from scan data
  server/
    BonjourAdvertiser.ts   # mDNS service advertisement
```

**Repo scanning:**
- Pass 1: Filesystem walk → directory + file nodes with metadata
- Git status overlay via `git status --porcelain`
- Language detection from file extension
- Sends full `RepoGraph` on connection; then `GraphDelta` on changes

**File watching (chokidar):**
- Watches repo root, ignores `node_modules`, `.git/objects`
- 200ms debounce
- On change: update in-memory graph → push `GraphDelta` to iPad

#### 5.3.2 iPad Graph View (Left Pane)

```
Views/
  Graph/
    GraphAtlasView.swift          # SwiftUI Canvas-rendered graph
    GraphNodeView.swift           # Folder/file node rendering
    GraphLayoutEngine.swift       # Fruchterman-Reingold force-directed
    GraphInteractionHandler.swift # Tap, drag, scope gestures
  Models/
    RepoGraph.swift               # Mirror of server graph model
    GraphNode.swift               # Directory/File node types
    GraphEdge.swift               # Containment/import edges
```

**Visual design:**
- Radial node graph (not flat tree)
- Folders = large circles (40–80pt, sized by descendant count)
- Files = small dots (16–24pt, color-coded by language)
- Double-tap folder = scope as primary context (node turns blue, others dim)

**Layout:**
- 35/65 split (graph/canvas), resizable via divider drag
- Snap points at 25%, 35%, 50%, 65%, collapsed (0%)
- Collapsible to a thin pill on the left edge

#### 5.3.3 Context Scoping

**New protocol messages:**

| Message | Direction | Purpose |
|---------|-----------|---------|
| `repo_graph` | Mac → iPad | Full graph snapshot on connect |
| `graph_delta` | Mac → iPad | Incremental graph updates |
| `scope_context` | iPad → Mac | User selected a folder for context |
| `context_manifest` | Mac → iPad | What's included in context (files, tokens, budget) |

**Scoping flow:**
1. User double-taps folder node on graph
2. iPad sends `scope_context` with folder path and instanceId
3. Mac computes Context Bundle (3 tiers):
   - Tier 1: Directory structure overview (~2k tokens)
   - Tier 2: File contents in priority order (entry points first, then boundary files, then most-imported) — up to ~80k tokens
   - Tier 3: Dependency summaries (~1–5k tokens)
4. Mac injects context preamble into Claude Code instance
5. Mac responds with `context_manifest` (what's included, token usage)
6. iPad shows visual indicators: scoped node glows blue, descendants brighten, others dim to 30%

**Token budget:** 15k global / 80k scoped / 60k conversation / 40k headroom = 200k total

#### 5.3.4 Bonjour Discovery
- Mac server advertises `_claude-notebook._tcp` on port 9160
- iPad uses `NWBrowser` to discover servers on local network
- No manual IP needed (fallback to manual entry still available)

### 5.4 Cross-Pane Interaction

**Signature gesture:** Pencil-drag a folder node from graph → drop on canvas:
- Drop on empty space → new Claude instance scoped to that folder
- Drop on existing card → update that card's context scope

**Bidirectional highlighting:**
- Tap graph node → flash related instance cards on canvas
- Tap instance card → highlight scoped folder on graph

### 5.5 Phase 2 Milestone Checklist

- [ ] PencilKit canvas with ink drawing (pressure-sensitive)
- [ ] Canvas objects: instance cards, text blocks, connectors
- [ ] Pan/zoom navigation, minimap
- [ ] Lasso select → send to Claude (text or image)
- [ ] Scratchpad drawings sent as images to Claude Code
- [ ] Responses appear as spatial cards on canvas
- [ ] Thread chains with directional connectors
- [ ] Repo graph renders in left pane (force-directed layout)
- [ ] Folder scoping: double-tap → context injection
- [ ] Context manifest with token budget display
- [ ] File watching → live graph updates on iPad
- [ ] Bonjour/mDNS discovery (no manual IP)
- [ ] Pencil-drag folder from graph to canvas spawns instance
- [ ] Layers (ink, Claude, notes) with toggle visibility

---

## 6. Phase 3 — Full Experience

### 6.1 Multi-Instance

- Up to 5 concurrent Claude Code processes
- Instance dock at bottom of canvas (color-coded pills)
- Each instance assigned a distinct color → tints response cards + connectors
- Drag content between instances (long-press → drag to dock)
- Canvas regions: draw a background rectangle, assign default instance to it

### 6.2 Code Review & Diff Workflow

#### 6.2.1 Changeset Model
When Claude Code edits files, a **Summary Card** appears on canvas:
```
┌────────────────────────────────────────┐
│ "Refactor auth middleware"    [🔵 #1]  │
│ 5 files changed  +47/-23              │
│ [Review Each]        [Accept All]      │
└────────────────────────────────────────┘
```

#### 6.2.2 Diff Cards
"Review Each" expands into per-file **Diff Cards**:
- Unified diff with syntax highlighting
- Scrollable, zoomable code
- Code peek: tap a symbol → popover with definition

#### 6.2.3 Approval Flow (3 modalities)

| Method | Approve | Reject |
|--------|---------|--------|
| **Button** | Tap [✓ Approve] | Tap [✗ Reject] |
| **Gesture** | Swipe card right | Swipe card left |
| **Draw** | Draw checkmark ✓ | Draw X on card |

#### 6.2.4 Annotation Feedback
- Draw directly on Diff Card with Apple Pencil
- Circle a region + write "fix this" → OCR captures annotation
- Strikethrough a line → "delete this"
- Send annotations back to Claude Code → receives structured feedback → produces v2

#### 6.2.5 Triage Bar
Bottom progress indicator:
```
████████░░░░  3/7 reviewed | ✓2 approved  ✗1 rejected  ◌4 pending  [Finalize →]
```

### 6.3 Git Integration

#### 6.3.1 Git Panel (slides up from bottom)
```
┌──────────────────────────────────────────┐
│ GIT PANEL                                │
│ Staging: ✓ auth.ts (+12/-8)             │
│          ✓ secrets.ts (+24/new)          │
│                                          │
│ Commit message:                          │
│ ┌──────────────────────────────────────┐ │
│ │ (type or handwrite with Pencil)      │ │
│ └──────────────────────────────────────┘ │
│                                          │
│ [Claude: Suggest]  [Commit]  [Commit+Push]│
└──────────────────────────────────────────┘
```

- Handwritten commit messages (PencilKit → OCR)
- Claude-suggested commit messages
- Branch management (create, switch, merge)
- PR creation via GitHub/GitLab API

#### 6.3.2 New Protocol Messages

| Message | Direction | Purpose |
|---------|-----------|---------|
| `review_changeset` | Mac → iPad | Files changed by Claude Code |
| `approve_file` | iPad → Mac | Approve a specific file change |
| `reject_file` | iPad → Mac | Reject with optional reason |
| `send_annotations` | iPad → Mac | Annotated diff feedback |
| `git_commit` | iPad → Mac | Commit approved files |
| `git_push` | iPad → Mac | Push to remote |
| `git_status` | Mac → iPad | Branch, staged files, etc. |

### 6.4 Multi-Agent Conflict Detection

When two instances touch the same file:
- File node on graph shows split dot (two colors) + warning triangle
- Conflict Card appears with three-way diff
- Resolution: auto-merge, accept one, delegate to Claude Code, or manual

### 6.5 Polish & UX

- Apple Pencil hover: tooltips, highlight nearby objects
- Pencil Pro squeeze: radial tool picker at cursor position
- Canvas tidy: auto-align, snap-to-grid, collapse groups
- Session persistence: SwiftData auto-save every 30s
- Offline mode: canvas works offline, queues sends for reconnection
- Accessibility: VoiceOver, Dynamic Type, Reduce Motion, high contrast
- Adaptive layout: two-pane at 900pt+; single-pane with tabs in compact

### 6.6 Phase 3 Milestone Checklist

- [ ] Multi-instance with color coding and instance dock
- [ ] Drag content between instances
- [ ] Canvas regions with default instance assignment
- [ ] Changeset summary cards from Claude Code file edits
- [ ] Diff cards with syntax-highlighted unified diff
- [ ] 3-way approval (button, swipe, draw)
- [ ] Apple Pencil annotation on diffs → feedback loop
- [ ] Triage bar with progress tracking
- [ ] Git panel: commit, push, branch management
- [ ] Handwritten commit messages
- [ ] Claude-suggested commit messages
- [ ] Multi-agent conflict detection and resolution
- [ ] TLS encryption for WebSocket
- [ ] Cost dashboard per instance
- [ ] Session persistence and offline support

---

## 7. File Structure — Final

### Mac Relay Server
```
mac-server/
  package.json
  tsconfig.json
  src/
    index.ts
    server/
      WebSocketServer.ts
      BonjourAdvertiser.ts
      MessageRouter.ts
    claude/
      InstanceManager.ts
      ClaudeInstance.ts
      StdinWriter.ts
      StdoutParser.ts
      StreamTranslator.ts
    repo/
      RepoScanner.ts
      FileWatcher.ts
      GitIntegration.ts
      GraphBuilder.ts
    protocol/
      types.ts
      schema.ts
    auth/
      SharedSecret.ts
```

### iPad App
```
ClaudeNotebook/
  App/
    ClaudeNotebookApp.swift
    AppState.swift
  Views/
    ContentView.swift              # Split view (graph + canvas)
    Connection/
      ConnectionView.swift
      ServerDiscoveryView.swift
    Canvas/
      ScratchpadView.swift
      InkLayerView.swift
      InstanceCardCanvasView.swift
      TextBlockView.swift
      ConnectorView.swift
      ResponseCardView.swift
      ToolbarView.swift
      MinimapView.swift
      LassoSelectionView.swift
    Graph/
      GraphAtlasView.swift
      GraphNodeView.swift
      GraphLayoutEngine.swift
      GraphInteractionHandler.swift
    Review/
      ChangesetSummaryView.swift
      DiffCardView.swift
      TriageBarView.swift
      GitPanelView.swift
    Instance/
      InstanceDockView.swift
      InstanceManagerSheet.swift
  Services/
    WebSocketService.swift
    BonjourDiscoveryService.swift
    MessageCodec.swift
    ImageExportService.swift
    HandwritingRecognitionService.swift
  Models/
    ProtocolTypes.swift
    ClaudeInstance.swift
    Message.swift
    CanvasState.swift
    CanvasObject.swift
    RepoGraph.swift
    GraphNode.swift
    Changeset.swift
```

---

## 8. Tech Stack Summary

### Mac Server
| Dependency | Purpose |
|-----------|---------|
| `typescript` | Type safety |
| `ws` | WebSocket server |
| `zod` | Runtime message validation |
| `chokidar` | File watching |
| `uuid` | Instance/session IDs |
| `bonjour-service` | mDNS advertisement |
| `ignore` | .gitignore parsing |

### iPad App
| Framework | Purpose |
|-----------|---------|
| SwiftUI | UI framework |
| PencilKit | Apple Pencil drawing |
| SwiftUI Canvas | Graph rendering |
| Network.framework | Bonjour/mDNS discovery (`NWBrowser`) |
| URLSession | WebSocket client (`URLSessionWebSocketTask`) |
| SwiftData | Local persistence |
| Vision.framework | Handwriting recognition (OCR) |

---

## 9. Getting Started

### Prerequisites
- Mac with Claude Code CLI installed (`claude --version` ≥ 2.1)
- Xcode 16+ (for iPad app development)
- Node.js 20+ (for Mac server)
- iPad with Apple Pencil (for testing)

### Quick Start — Phase 1

**1. Mac Server:**
```bash
cd mac-server
npm install
npm run dev   # starts server on port 9160
```

**2. iPad App:**
```bash
open ClaudeNotebook/ClaudeNotebook.xcodeproj
# Build & run on iPad simulator or device
# Enter Mac's IP address to connect
```

**3. Test:**
- Tap "Connect" on iPad
- Tap "+ New Instance" → enter working directory path
- Type a prompt → see Claude Code respond in real-time

---

## 10. Risk & Open Questions

| Risk | Mitigation |
|------|-----------|
| Claude Code `stream-json` API changes | Pin to known working version; integration tests |
| PencilKit + SwiftUI Canvas layering | Prototype early in Phase 2; fallback to UIKit hosting |
| Force-directed graph performance at scale | Limit to 2 depth levels initially; lazy expand |
| Network latency on large image sends | Compress PNG; cap at 1024px; consider JPEG for photos |
| Token budget estimation accuracy | Use chars/3.5 heuristic; show actual usage in context manifest |
| Multiple Claude Code instances = high API cost | Default cost cap per instance ($5); surface costs prominently |
