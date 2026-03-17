# Claude Notebook -- System Architecture

**Version:** 0.1 (Design Phase)
**Date:** 2026-03-17
**Status:** Draft


## 1. System Overview

Claude Notebook is a two-component system: an iPad app with a PencilKit
drawing canvas and interactive repository graph, connected over the local
network to a Mac relay server that manages Claude Code CLI instances.  Users
sketch ideas, annotate code, and issue natural-language instructions on the
iPad; the Mac server translates these into Claude Code sessions operating on
real repositories.

```
+-------------------------------------------------------------------+
|                          LOCAL NETWORK                             |
|                                                                   |
|  +---------------------------+     WebSocket      +-----------+   |
|  |       Mac Relay Server    |<==================>|  iPad App |   |
|  |                           |    (mDNS/Bonjour   |           |   |
|  |  +-----+ +-----+ +-----+ |     discovery)      | PencilKit |   |
|  |  | CC1 | | CC2 | | CC3 | |                     | RepoGraph |   |
|  |  +--+--+ +--+--+ +--+--+ |                     +-----------+   |
|  |     |       |       |     |                                    |
|  |  +--v-------v-------v--+  |                                    |
|  |  |   File System / Git  | |                                    |
|  |  +----------------------+ |                                    |
|  +---------------------------+                                    |
+-------------------------------------------------------------------+

CC1..N = Claude Code CLI instances (child processes)
```


## 2. Mac Relay Server

### 2.1 Technology Choice: Node.js (TypeScript)

**Decision:** Node.js with TypeScript.

**Rationale:**
- Claude Code itself is a Node.js application.  Spawning it via
  `child_process` is native and zero-friction.
- The `ws` library is the most battle-tested WebSocket implementation outside
  of browsers.
- `chokidar` provides robust cross-platform file watching.
- TypeScript gives type safety for the message protocol without a compilation
  toolchain heavier than `tsc`.
- npm/npx makes distribution trivial -- users can `npx claude-notebook-server`
  with no install step.

Alternatives considered:
- **Swift (via Vapor/Hummingbird):** Strong type sharing with the iPad app,
  but spawning and managing child processes is significantly more awkward in
  Swift than in Node.  The WebSocket story in server-side Swift is also less
  mature.
- **Python:** Good subprocess management, but lacks native streaming JSON
  parsing ergonomics and the WebSocket ecosystem is weaker for long-lived
  bidirectional connections.

### 2.2 Claude Code CLI Integration

Claude Code v2.1+ exposes a powerful non-interactive mode.  The relay server
uses it as follows:

#### 2.2.1 Spawning Strategy

Each "instance" is a long-lived child process running:

```
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --verbose \
  --include-partial-messages \
  --session-id <uuid> \
  --model <model> \
  --permission-mode default \
  --add-dir <scoped-directories...>
```

Key flags and their purpose:

| Flag | Purpose |
|---|---|
| `-p` (print mode) | Non-interactive; reads stdin, writes stdout |
| `--input-format stream-json` | Accept structured JSON messages on stdin (one JSON object per line) |
| `--output-format stream-json` | Emit structured JSON events on stdout |
| `--verbose` | Required for stream-json output |
| `--include-partial-messages` | Stream token-by-token deltas for real-time display |
| `--session-id <uuid>` | Deterministic session ID; enables `--resume` for session continuity |
| `--add-dir <path>` | Scope the instance to specific repo subdirectories |
| `--dangerously-skip-permissions` | OPTIONAL, only for sandboxed environments |
| `--max-budget-usd <n>` | Cost guardrail per instance |
| `--append-system-prompt` | Inject notebook-specific instructions |

#### 2.2.2 Sending Messages (stdin protocol)

Messages are written to the child process's stdin, one JSON line at a time:

```json
// Text-only message
{"type":"user","message":{"role":"user","content":"Refactor the auth module"}}

// Multimodal message (text + image from scratchpad)
{"type":"user","message":{"role":"user","content":[
  {"type":"text","text":"Implement the architecture shown in this diagram:"},
  {"type":"image","source":{
    "type":"base64",
    "media_type":"image/png",
    "data":"<base64-encoded-png>"
  }}
]}}
```

**Verified behavior:** The `stream-json` input format accepts Anthropic-style
content blocks, including `image` blocks with base64 data.  This was confirmed
experimentally against Claude Code v2.1.77.

#### 2.2.3 Reading Responses (stdout protocol)

Claude Code emits newline-delimited JSON objects on stdout.  The relay server
parses each line and translates relevant events into WebSocket messages.

Event types emitted by Claude Code:

| Event type | Subtype | Use |
|---|---|---|
| `system` | `init` | Session initialized; contains session_id, available tools, model info |
| `assistant` | -- | Complete assistant message (full content array) |
| `stream_event` | `message_start` | Streaming began |
| `stream_event` | `content_block_start` | New content block (text or tool_use) |
| `stream_event` | `content_block_delta` | Incremental token/delta |
| `stream_event` | `content_block_stop` | Block finished |
| `stream_event` | `message_delta` | Stop reason, final usage |
| `stream_event` | `message_stop` | Message complete |
| `result` | `success` / `error` | Turn complete; includes cost, duration, usage stats |

#### 2.2.4 Session Lifecycle

```
                    spawn()
iPad: launch_instance ---------> Node: child_process.spawn("claude", [...])
                                       |
                                       v
                                 Parse "system/init" event
                                 Extract session_id
                                       |
iPad: send_prompt  ---------> stdin.write(JSON + "\n")
                                       |
                                 stdout line-by-line parsing
                                       |
iPad: <-- stream_token  <---- content_block_delta events
iPad: <-- stream_token  <---- content_block_delta events
iPad: <-- turn_complete  <--- result event
                                       |
iPad: send_prompt  ---------> stdin.write(JSON + "\n")  (multi-turn)
                                       |
iPad: kill_instance  -------> child.kill("SIGTERM")
                              child.stdin.end()
```

**Session resumption:** If the child process dies or is intentionally
terminated, the relay can resume via:
```
claude -p --resume <session-id> --output-format stream-json --verbose
```
The `--session-id` flag on initial spawn ensures the ID is deterministic and
known to the relay server.

### 2.3 Process Manager

```
+-------------------------------------------------------+
|                  InstanceManager                       |
|                                                        |
|  instances: Map<instanceId, ClaudeInstance>             |
|                                                        |
|  +--------------------------------------------------+  |
|  |  ClaudeInstance                                   |  |
|  |    instanceId: string (UUIDv4)                    |  |
|  |    sessionId: string (UUIDv4)                     |  |
|  |    process: ChildProcess                          |  |
|  |    cwd: string                                    |  |
|  |    scopedDirs: string[]                           |  |
|  |    state: "starting" | "ready" | "busy" | "dead"  |  |
|  |    currentTurnId: string | null                   |  |
|  |    costAccumulator: number                        |  |
|  |    stdinWriter: Writable (line-buffered)          |  |
|  |    stdoutParser: NdjsonParser                     |  |
|  +--------------------------------------------------+  |
|                                                        |
|  Methods:                                              |
|    launch(cwd, opts) -> instanceId                     |
|    sendPrompt(instanceId, content) -> void             |
|    sendMultimodal(instanceId, text, imageB64) -> void  |
|    kill(instanceId) -> void                            |
|    resume(instanceId) -> void                          |
|    getStatus(instanceId) -> InstanceStatus             |
+-------------------------------------------------------+
```

### 2.4 Repository Analysis Engine

The relay server builds and maintains an in-memory model of the repository
structure to power the iPad graph view.

#### 2.4.1 Repo Scanner

```typescript
interface RepoNode {
  id: string;            // relative path from repo root
  name: string;          // basename
  type: "file" | "directory";
  children?: string[];   // child node IDs (directories only)
  size: number;          // bytes (files only)
  language?: string;     // detected from extension
  gitStatus?: "modified" | "added" | "deleted" | "untracked" | "clean";
  lastModified: number;  // epoch ms
}

interface RepoGraph {
  root: string;          // root node ID
  nodes: Map<string, RepoNode>;
  metadata: {
    totalFiles: number;
    totalDirs: number;
    gitBranch?: string;
    gitRemote?: string;
  };
}
```

**Implementation:**
- Initial scan: recursive `fs.readdir` with `withFileTypes`, respecting
  `.gitignore` via the `ignore` npm package.
- Git status: shell out to `git status --porcelain` and `git branch --show-current`.
- Language detection: extension mapping (`.ts` -> TypeScript, etc.).

#### 2.4.2 File Watcher

Uses `chokidar` to watch the repo root:

```
chokidar.watch(repoRoot, {
  ignored: [/node_modules/, /\.git\/objects/],
  persistent: true,
  ignoreInitial: true
})
```

On change, the watcher:
1. Updates the in-memory `RepoGraph`.
2. Broadcasts a `repo_graph_delta` message to all connected iPad clients.
3. If the changed file is within a scoped directory of an active instance,
   optionally notifies that instance.

### 2.5 WebSocket Server

**Library:** `ws` (Node.js)

**Port:** 9160 (default, configurable)

**Connection model:** One WebSocket connection per iPad client.  Multiple iPad
clients can connect simultaneously (for multi-user scenarios), but in the MVP
a single connection is assumed.

```
+------------------------------------------+
|           WebSocket Server               |
|                                          |
|  Port 9160                               |
|  Path: /ws                               |
|                                          |
|  on("connection"):                       |
|    - Authenticate (shared secret)        |
|    - Register client                     |
|    - Send current repo_graph snapshot    |
|    - Send active instance list           |
|                                          |
|  on("message"):                          |
|    - Parse JSON                          |
|    - Route by message type               |
|    - Dispatch to InstanceManager /       |
|      RepoScanner as appropriate          |
|                                          |
|  Outbound broadcasting:                  |
|    - Stream events from Claude Code      |
|    - File change notifications           |
|    - Instance lifecycle events           |
+------------------------------------------+
```

### 2.6 Service Discovery: Bonjour/mDNS

The Mac server advertises itself on the local network using the `bonjour`
(or `mdns`) npm package:

```
Service Type: _claude-notebook._tcp
Port: 9160
TXT records:
  version=1
  server-name=<hostname>
  repo-count=<n>
```

The iPad app discovers available servers via `NWBrowser` (Network framework),
filtering for `_claude-notebook._tcp`.  No manual IP configuration needed.

### 2.7 Server Directory Structure

```
mac-server/
  package.json
  tsconfig.json
  src/
    index.ts                  # Entry point, CLI arg parsing
    server/
      WebSocketServer.ts      # ws server setup, connection handling
      BonjourAdvertiser.ts    # mDNS service advertisement
      MessageRouter.ts        # Dispatch inbound messages to handlers
    claude/
      InstanceManager.ts      # Spawn, manage, kill Claude Code processes
      ClaudeInstance.ts        # Single instance wrapper
      StdinWriter.ts          # Line-buffered JSON writer to stdin
      StdoutParser.ts         # NDJSON parser for stdout
      StreamTranslator.ts     # Convert CC events to WebSocket messages
    repo/
      RepoScanner.ts          # Full repo tree scan
      FileWatcher.ts          # chokidar wrapper
      GitIntegration.ts       # git status, branch, diff
      GraphBuilder.ts         # Build RepoGraph from scan data
    protocol/
      types.ts                # All message type definitions
      schema.ts               # Runtime validation (zod)
    auth/
      SharedSecret.ts         # Simple pre-shared key auth
```


## 3. Communication Protocol

### 3.1 Transport

- **WebSocket** over TCP on the local network.
- All messages are UTF-8 JSON (text frames).  Exception: large image
  transfers MAY use binary frames (see Section 3.4).
- Each message has a top-level `type` field for routing.
- Request-response pairs are correlated via a `requestId` field (UUIDv4).
- Server-initiated events use a `seq` monotonic counter for ordering.

### 3.2 Message Envelope

```json
{
  "type": "<message_type>",
  "requestId": "<uuid>",         // present on request/response pairs
  "seq": 42,                      // present on server-initiated events
  "timestamp": 1710700000000,     // epoch ms
  "payload": { ... }              // type-specific data
}
```

### 3.3 Message Types -- Complete Catalog

#### 3.3.1 Instance Lifecycle

**`launch_instance`** (iPad -> Mac)
```json
{
  "type": "launch_instance",
  "requestId": "...",
  "payload": {
    "cwd": "/Users/dev/myproject",
    "scopedDirs": ["src/auth", "src/models"],
    "model": "sonnet",
    "systemPrompt": "You are working on an authentication refactor.",
    "maxBudgetUsd": 5.00,
    "permissionMode": "default"
  }
}
```

**`instance_launched`** (Mac -> iPad)
```json
{
  "type": "instance_launched",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "sessionId": "...",
    "state": "ready",
    "availableTools": ["Bash", "Edit", "Read", "Write", ...],
    "model": "claude-opus-4-6"
  }
}
```

**`kill_instance`** (iPad -> Mac)
```json
{
  "type": "kill_instance",
  "requestId": "...",
  "payload": {
    "instanceId": "..."
  }
}
```

**`instance_killed`** (Mac -> iPad)
```json
{
  "type": "instance_killed",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "finalCostUsd": 0.47
  }
}
```

**`instance_status`** (Mac -> iPad, unsolicited)
```json
{
  "type": "instance_status",
  "seq": 12,
  "payload": {
    "instanceId": "...",
    "state": "busy",
    "currentTurnId": "...",
    "totalCostUsd": 0.23
  }
}
```

#### 3.3.2 Prompting and Streaming

**`send_prompt`** (iPad -> Mac)
```json
{
  "type": "send_prompt",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "content": "Refactor the auth module to use JWT"
  }
}
```

**`send_multimodal`** (iPad -> Mac)
```json
{
  "type": "send_multimodal",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "content": [
      {"type": "text", "text": "Implement the architecture in this sketch:"},
      {"type": "image_ref", "imageId": "img-abc123"}
    ]
  }
}
```
(The image data is sent separately via `upload_image`; see Section 3.4.)

**`stream_delta`** (Mac -> iPad)
```json
{
  "type": "stream_delta",
  "seq": 15,
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "blockIndex": 0,
    "blockType": "text",
    "delta": "Here's my plan for"
  }
}
```

**`stream_tool_use`** (Mac -> iPad)
```json
{
  "type": "stream_tool_use",
  "seq": 16,
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "blockIndex": 1,
    "toolName": "Edit",
    "toolInput": {
      "file_path": "/Users/dev/myproject/src/auth/jwt.ts",
      "old_string": "...",
      "new_string": "..."
    },
    "status": "pending"
  }
}
```

**`turn_complete`** (Mac -> iPad)
```json
{
  "type": "turn_complete",
  "seq": 20,
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "result": "Refactored auth module to use JWT tokens...",
    "stopReason": "end_turn",
    "costUsd": 0.12,
    "durationMs": 4500,
    "usage": {
      "inputTokens": 1500,
      "outputTokens": 800,
      "cacheReadTokens": 15000,
      "cacheCreationTokens": 3000
    }
  }
}
```

**`stream_error`** (Mac -> iPad)
```json
{
  "type": "stream_error",
  "seq": 21,
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "error": "API Error: 429 rate_limit_exceeded",
    "recoverable": true
  }
}
```

#### 3.3.3 Repository Graph

**`request_repo_graph`** (iPad -> Mac)
```json
{
  "type": "request_repo_graph",
  "requestId": "...",
  "payload": {
    "cwd": "/Users/dev/myproject",
    "maxDepth": 6,
    "includeGitStatus": true
  }
}
```

**`repo_graph`** (Mac -> iPad)
```json
{
  "type": "repo_graph",
  "requestId": "...",
  "payload": {
    "root": ".",
    "nodes": [
      {
        "id": ".",
        "name": "myproject",
        "type": "directory",
        "children": ["src", "tests", "package.json", "README.md"]
      },
      {
        "id": "src",
        "name": "src",
        "type": "directory",
        "children": ["src/auth", "src/models", "src/index.ts"]
      },
      {
        "id": "src/auth/jwt.ts",
        "name": "jwt.ts",
        "type": "file",
        "size": 2340,
        "language": "typescript",
        "gitStatus": "modified"
      }
    ],
    "metadata": {
      "totalFiles": 47,
      "totalDirs": 12,
      "gitBranch": "feature/jwt-auth",
      "gitRemote": "origin/main"
    }
  }
}
```

**`repo_graph_delta`** (Mac -> iPad, unsolicited -- pushed on file change)
```json
{
  "type": "repo_graph_delta",
  "seq": 30,
  "payload": {
    "cwd": "/Users/dev/myproject",
    "changes": [
      {"action": "modified", "nodeId": "src/auth/jwt.ts", "node": { ... }},
      {"action": "added",    "nodeId": "src/auth/refresh.ts", "node": { ... }},
      {"action": "deleted",  "nodeId": "src/auth/old-auth.ts"}
    ]
  }
}
```

#### 3.3.4 Context Scoping

**`scope_context`** (iPad -> Mac)
```json
{
  "type": "scope_context",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "scopedDirs": ["src/auth", "src/models"],
    "excludePatterns": ["*.test.ts", "__mocks__"]
  }
}
```

**`context_scoped`** (Mac -> iPad)
```json
{
  "type": "context_scoped",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "effectiveDirs": ["src/auth", "src/models"],
    "fileCount": 12,
    "estimatedTokens": 8500
  }
}
```

Note: Context scoping for an already-running instance is achieved by injecting
a system prompt update into the next user message:

```
"Focus only on files within: src/auth, src/models.
Do not read or modify files outside these directories."
```

For NEW instances, `--add-dir` is used at spawn time to restrict tool access.

#### 3.3.5 Diff Review / Change Approval

**`pending_changes`** (Mac -> iPad, unsolicited)
```json
{
  "type": "pending_changes",
  "seq": 35,
  "payload": {
    "instanceId": "...",
    "turnId": "...",
    "changes": [
      {
        "changeId": "chg-001",
        "filePath": "src/auth/jwt.ts",
        "tool": "Edit",
        "diff": "--- a/src/auth/jwt.ts\n+++ b/src/auth/jwt.ts\n@@ -10,3 +10,5 @@...",
        "status": "pending_review"
      }
    ]
  }
}
```

**`approve_change`** (iPad -> Mac)
```json
{
  "type": "approve_change",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "changeIds": ["chg-001", "chg-002"],
    "action": "approve"
  }
}
```

**`reject_change`** (iPad -> Mac)
```json
{
  "type": "reject_change",
  "requestId": "...",
  "payload": {
    "instanceId": "...",
    "changeIds": ["chg-003"],
    "action": "reject",
    "reason": "Don't change the public API surface"
  }
}
```

#### 3.3.6 Server Discovery and Auth

**`handshake`** (iPad -> Mac, first message after WebSocket open)
```json
{
  "type": "handshake",
  "payload": {
    "clientVersion": "1.0.0",
    "protocolVersion": 1,
    "authToken": "<pre-shared-secret>",
    "deviceName": "Ajay's iPad Pro"
  }
}
```

**`handshake_ack`** (Mac -> iPad)
```json
{
  "type": "handshake_ack",
  "payload": {
    "serverVersion": "1.0.0",
    "protocolVersion": 1,
    "hostname": "Ajay-MacBook-Pro.local",
    "availableRepos": [
      {"path": "/Users/dev/myproject", "name": "myproject", "gitBranch": "main"}
    ],
    "activeInstances": []
  }
}
```

### 3.4 Image Transfer Strategy

Images from the PencilKit scratchpad are potentially large (Retina resolution
canvases).  Two transfer methods are supported:

**Method A: Inline Base64 (for images < 500 KB)**

Embedded directly in `send_multimodal` messages.  Simple, no extra round-trips.

**Method B: Chunked Binary Upload (for images >= 500 KB)**

```
1. iPad sends:  {"type":"upload_image_start","payload":{"imageId":"img-abc","totalBytes":1200000,"mimeType":"image/png"}}
2. iPad sends:  [binary frame: chunk 1 (64 KB)]
3. iPad sends:  [binary frame: chunk 2 (64 KB)]
   ...
N. iPad sends:  {"type":"upload_image_end","payload":{"imageId":"img-abc","checksum":"sha256:..."}}
N+1. Mac sends: {"type":"image_uploaded","payload":{"imageId":"img-abc","status":"ok"}}
```

The Mac server reassembles the image in a temp directory.  When `send_multimodal`
references `imageId`, the server reads the file and injects it as a base64
content block into the Claude Code stdin message.

**Recommendation for MVP:** Use Method A only.  PencilKit exports can be
downscaled to reasonable sizes (1024x768 or similar) before transfer.  At
PNG compression, this is typically 100-300 KB.


## 4. iPad App Architecture

### 4.1 App Structure (SwiftUI)

```
ClaudeNotebook/
  ClaudeNotebookApp.swift          # @main, app lifecycle

  Models/
    AppState.swift                  # Global app state (ObservableObject)
    Instance.swift                  # Claude Code instance model
    RepoGraph.swift                 # RepoNode, RepoGraph structs
    Message.swift                   # Conversation message model
    CanvasState.swift               # PencilKit drawing state
    ProtocolTypes.swift             # Mirror of server protocol types

  Services/
    ConnectionService.swift         # WebSocket client + mDNS discovery
    MessageSerializer.swift         # JSON encode/decode for protocol
    ImageExporter.swift             # PencilKit -> PNG export
    PersistenceService.swift        # Local storage (SwiftData)

  ViewModels/
    ServerBrowserVM.swift           # Discover and connect to servers
    WorkspaceVM.swift               # Main workspace orchestration
    ScratchpadVM.swift              # PencilKit canvas logic
    ConversationVM.swift            # Message list, streaming text
    RepoGraphVM.swift               # Graph layout, selection state
    InstanceManagerVM.swift         # Instance lifecycle UI
    DiffReviewVM.swift              # Change approval workflow

  Views/
    ServerBrowserView.swift         # Server discovery / connection screen
    WorkspaceView.swift             # Main split-view container
    Scratchpad/
      ScratchpadView.swift          # PencilKit canvas + toolbar
      RegionSelectorView.swift      # Lasso tool for selecting regions
      ScratchpadToolbar.swift       # Pen, eraser, color, send button
    Conversation/
      ConversationView.swift        # Message list (scrolling)
      MessageBubbleView.swift       # Individual message rendering
      StreamingTextView.swift       # Live token-by-token text display
      ToolUseView.swift             # Visual display of tool invocations
    RepoGraph/
      RepoGraphView.swift           # Graph container
      GraphNodeView.swift           # Individual node (file/folder)
      GraphEdgeView.swift           # Connection lines
      GraphLayoutEngine.swift       # Force-directed / tree layout
    DiffReview/
      DiffReviewSheet.swift         # Modal for reviewing changes
      DiffLineView.swift            # Syntax-highlighted diff lines

  Utilities/
    Haptics.swift                   # Haptic feedback helpers
    Theme.swift                     # Colors, typography
```

### 4.2 State Management

```
                      +-------------------+
                      |     AppState      |  (singleton ObservableObject)
                      |                   |
                      |  connectionState  |  .disconnected | .connecting | .connected
                      |  serverInfo       |  ServerInfo?
                      |  instances        |  [Instance]
                      |  activeInstance   |  Instance?
                      |  repoGraph        |  RepoGraph?
                      +--------+----------+
                               |
              +----------------+----------------+
              |                |                |
    +---------v----+  +--------v-------+  +-----v----------+
    | ScratchpadVM |  | ConversationVM |  | RepoGraphVM    |
    |              |  |                |  |                 |
    | canvasData   |  | messages       |  | selectedNodes   |
    | selectedRegion|  | isStreaming   |  | layoutPositions |
    | exportedImage|  | partialText   |  | expandedDirs    |
    +--------------+  +----------------+  +-----------------+
```

**Pattern:** Each ViewModel is an `@Observable` class (Swift 5.9+).
`AppState` is injected via `@Environment`.  ViewModels hold view-specific
state; shared state lives in `AppState`.  The `ConnectionService` is the
single source of truth for all server communication -- ViewModels call
methods on it and observe published state.

### 4.3 PencilKit Integration

```swift
// ScratchpadView wraps PKCanvasView via UIViewRepresentable
struct ScratchpadView: UIViewRepresentable {
    @Binding var canvasData: PKDrawing
    @Binding var tool: PKTool

    func makeUIView(context: Context) -> PKCanvasView { ... }
    func updateUIView(_ uiView: PKCanvasView, context: Context) { ... }
}
```

**Key capabilities:**
- Full Apple Pencil support (pressure, tilt, azimuth).
- Tool palette: pen, marker, pencil, eraser, lasso (region selection).
- Region selection via lasso -> export selected region as PNG for sending
  to Claude Code.
- Pinch-to-zoom on the canvas.
- Layers support (optional Phase 3): separate layers for user drawing vs.
  Claude annotations.

**Export pipeline:**
```
PKDrawing.image(from:scale:)
    -> UIImage (cropped to selected region or full canvas)
    -> scaled to max 1024px on longest edge
    -> PNG data
    -> base64 encoded
    -> sent via WebSocket as send_multimodal message
```

### 4.4 Graph Rendering

**Decision:** Custom SwiftUI + Canvas API (iOS 16+).

**Rationale against alternatives:**
- **SceneKit:** 3D is overkill; the overhead of a 3D renderer for a 2D
  graph is wasteful on iPad battery.
- **SpriteKit:** Viable but awkward to integrate with SwiftUI state
  management.  The imperative scene graph model fights SwiftUI's
  declarative paradigm.
- **Third-party libraries (e.g., Swift Charts, GraphViz):** Either too
  limited or require bridging to UIKit.
- **Custom Canvas API:** The `Canvas` view in SwiftUI provides a
  high-performance 2D drawing surface with direct `GraphicsContext` access.
  Combined with `DragGesture` and `MagnificationGesture`, it provides
  everything needed.

**Layout algorithm:** Force-directed graph layout (Fruchterman-Reingold)
computed in a background task.  Directory nodes exert stronger repulsion;
parent-child edges exert attraction.  The layout stabilizes after ~100
iterations and then enters a low-power "maintenance" mode.

```
+-- RepoGraphView (Canvas) ---------------------------+
|                                                      |
|    [src/]----+----[auth/]----[jwt.ts]               |
|              |                                       |
|              +----[models/]----[User.ts]            |
|              |               |                       |
|              |               +--[Post.ts]           |
|              +----[index.ts]                         |
|                                                      |
|    [tests/]----[auth.test.ts]                       |
|             |                                        |
|             +--[models.test.ts]                      |
|                                                      |
|  LEGEND:  [folder/] = directory   [file] = file      |
|           BLUE = selected scope   RED = modified      |
+------------------------------------------------------+
```

**Interactions:**
- Tap file node: show file info popover (size, language, git status).
- Tap directory node: toggle expand/collapse.
- Long-press directory: set as scope for active Claude Code instance
  (sends `scope_context` message).
- Pinch: zoom in/out.
- Pan: scroll the graph.
- Double-tap: fit graph to screen.
- Nodes colored by git status (green=added, yellow=modified, red=deleted,
  blue=selected scope).

### 4.5 WebSocket Client

Using `URLSessionWebSocketTask` (Foundation, iOS 13+):

```swift
class ConnectionService: ObservableObject {
    private var webSocket: URLSessionWebSocketTask?
    private var browser: NWBrowser?          // Bonjour discovery

    @Published var connectionState: ConnectionState = .disconnected
    @Published var discoveredServers: [ServerInfo] = []

    // Discovery
    func startBrowsing()                     // NWBrowser for _claude-notebook._tcp
    func stopBrowsing()

    // Connection
    func connect(to server: ServerInfo)
    func disconnect()

    // Sending
    func send(_ message: ProtocolMessage) async throws

    // Receiving (internal loop)
    private func receiveLoop() async         // Continuously reads messages

    // Delegates / callbacks
    var onMessage: ((ProtocolMessage) -> Void)?
}
```

**Reconnection strategy:** Exponential backoff starting at 1 second, capping
at 30 seconds.  The iPad app shows a "Reconnecting..." banner.  On reconnect,
it sends a new `handshake` and the server replays the current state
(active instances, repo graph).

### 4.6 Local Persistence (SwiftData)

```swift
@Model class SavedCanvas {
    var id: UUID
    var name: String
    var drawingData: Data        // PKDrawing serialized
    var createdAt: Date
    var lastModifiedAt: Date
    var associatedInstanceId: UUID?
}

@Model class ConversationHistory {
    var id: UUID
    var instanceId: UUID
    var serverSessionId: String
    var messages: [SavedMessage]
    var totalCostUsd: Double
    var createdAt: Date
}

@Model class SavedMessage {
    var role: String             // "user" | "assistant"
    var content: String
    var imageData: Data?
    var toolUses: [String]       // summary of tool uses
    var timestamp: Date
}

@Model class ServerBookmark {
    var id: UUID
    var hostname: String
    var port: Int
    var lastConnectedAt: Date
    var authToken: String        // stored in Keychain, reference here
}
```


## 5. Data Flow Diagrams

### 5.1 Text Prompt Flow

```
iPad                          Mac Server                    Claude Code CLI
 |                               |                               |
 |  send_prompt(text)            |                               |
 |------------------------------>|                               |
 |                               |  stdin.write(JSON\n)          |
 |                               |------------------------------>|
 |                               |                               |
 |                               |  stdout: stream_event         |
 |                               |  (content_block_delta)        |
 |                               |<------------------------------|
 |  stream_delta(token)          |                               |
 |<------------------------------|                               |
 |                               |  stdout: stream_event         |
 |                               |  (content_block_delta)        |
 |                               |<------------------------------|
 |  stream_delta(token)          |                               |
 |<------------------------------|                               |
 |                               |  ...repeats...               |
 |                               |                               |
 |                               |  stdout: result               |
 |                               |<------------------------------|
 |  turn_complete(result,cost)   |                               |
 |<------------------------------|                               |
 |                               |                               |
 v  Render streamed text in      v                               v
    ConversationView
```

### 5.2 Scratchpad Drawing -> Image -> Claude Flow

```
iPad                                    Mac Server                Claude Code
 |                                         |                         |
 | User draws on PencilKit canvas          |                         |
 | User lasso-selects a region             |                         |
 | User taps "Send to Claude"             |                         |
 |                                         |                         |
 | [ScratchpadVM]                          |                         |
 |   PKDrawing.image(from: rect)           |                         |
 |   -> UIImage (cropped)                  |                         |
 |   -> scaled to 1024px max edge          |                         |
 |   -> PNG data                           |                         |
 |   -> base64 string                      |                         |
 |                                         |                         |
 | send_multimodal(text + image_b64)       |                         |
 |---------------------------------------->|                         |
 |                                         |                         |
 |                                         | Build stdin message:    |
 |                                         | {"type":"user",         |
 |                                         |  "message":{            |
 |                                         |   "role":"user",        |
 |                                         |   "content":[           |
 |                                         |    {"type":"text",...}, |
 |                                         |    {"type":"image",     |
 |                                         |     "source":{          |
 |                                         |      "type":"base64",   |
 |                                         |      "media_type":      |
 |                                         |       "image/png",      |
 |                                         |      "data":"..."}}]}}  |
 |                                         |                         |
 |                                         | stdin.write(JSON\n)     |
 |                                         |------------------------>|
 |                                         |                         |
 |                                         | Claude sees the image   |
 |                                         | and responds            |
 |                                         |<------------------------|
 |  stream_delta / turn_complete           |                         |
 |<----------------------------------------|                         |
```

### 5.3 Folder Selection -> Context Scoping Flow

```
iPad                              Mac Server                  Claude Code
 |                                   |                            |
 | User long-presses "src/auth"      |                            |
 |   on the RepoGraphView           |                            |
 |                                   |                            |
 | scope_context(                    |                            |
 |   instanceId, ["src/auth"])       |                            |
 |---------------------------------->|                            |
 |                                   |                            |
 |                                   | IF instance is idle:       |
 |                                   |   Kill current process     |
 |                                   |   Respawn with:            |
 |                                   |     --add-dir src/auth     |
 |                                   |     --resume <session-id>  |
 |                                   |   OR                       |
 |                                   | IF instance is active:     |
 |                                   |   Queue for next turn;     |
 |                                   |   prepend system message   |
 |                                   |   to next prompt           |
 |                                   |                            |
 |                                   | Update instance metadata   |
 |                                   |                            |
 | context_scoped(                   |                            |
 |   effectiveDirs, fileCount,       |                            |
 |   estimatedTokens)                |                            |
 |<----------------------------------|                            |
 |                                   |                            |
 | [RepoGraphVM]                     |                            |
 |   Highlight "src/auth" subtree    |                            |
 |   in blue on the graph            |                            |
```

### 5.4 File Change Detection Flow

```
File System          Mac Server                    iPad
    |                    |                           |
    | (file saved by     |                           |
    |  Claude Code or    |                           |
    |  external editor)  |                           |
    |                    |                           |
    | chokidar event     |                           |
    |  "change" or "add" |                           |
    |------------------->|                           |
    |                    |                           |
    |                    | Update RepoGraph node     |
    |                    | Run git status on file    |
    |                    |                           |
    |                    | repo_graph_delta(          |
    |                    |   changes: [{              |
    |                    |     action: "modified",    |
    |                    |     nodeId: "src/auth/...",|
    |                    |     node: {...}            |
    |                    |   }])                      |
    |                    |-------------------------->|
    |                    |                           |
    |                    |                           | [RepoGraphVM]
    |                    |                           |   Update node color
    |                    |                           |   Pulse animation
    |                    |                           |   on changed node
```


## 6. Authentication and Security

Since this operates on a local network (not the internet), the security
model is lightweight but sufficient:

### 6.1 Pairing Flow

1. Mac server generates a 6-digit pairing code on first launch, displayed
   in the terminal.
2. iPad app discovers the server via Bonjour and prompts for the pairing code.
3. On successful pairing, the server issues a 256-bit shared secret (stored
   in macOS Keychain on the server, iOS Keychain on the iPad).
4. All subsequent WebSocket connections include the shared secret in the
   `handshake` message.
5. The server validates the secret and rejects unknown clients.

### 6.2 Transport Security

- WebSocket runs over `wss://` (TLS) using a self-signed certificate
  generated at server startup.
- The iPad app trusts the certificate after pairing (certificate pinning
  stored alongside the shared secret).
- For MVP: plain `ws://` is acceptable on a trusted home/office network.
  TLS is a Phase 3 enhancement.


## 7. MVP Phasing

### Phase 1: Core Pipeline (Weeks 1-3)

**Goal:** Text prompt from iPad reaches Claude Code on Mac, streamed response
appears on iPad.

```
Deliverables:
  Mac Server:
    [x] Node.js project scaffold with TypeScript
    [x] Single Claude Code instance management (spawn, stdin, stdout parsing)
    [x] WebSocket server on fixed port (no Bonjour yet)
    [x] Basic message routing: launch_instance, send_prompt, stream_delta, turn_complete
    [x] No auth (local network trust)

  iPad App:
    [x] Manual server connection (enter IP:port)
    [x] Single-screen layout: text input field + conversation scroll view
    [x] Send text prompt, display streamed response
    [x] Basic instance lifecycle (launch on connect, kill on disconnect)

  Protocol:
    [x] handshake / handshake_ack
    [x] launch_instance / instance_launched
    [x] send_prompt
    [x] stream_delta
    [x] turn_complete

  NOT included:
    - PencilKit
    - Repo graph
    - Multi-instance
    - Image support
    - Bonjour discovery
    - Auth
```

### Phase 2: Drawing + Repo Graph (Weeks 4-7)

**Goal:** PencilKit scratchpad sends drawings to Claude Code.  Repo graph
displayed and usable for context scoping.

```
Deliverables:
  Mac Server:
    [x] Repo scanner and graph builder
    [x] File watcher (chokidar)
    [x] Bonjour/mDNS advertisement
    [x] Multimodal stdin message construction (image injection)
    [x] repo_graph, repo_graph_delta messages
    [x] scope_context handling

  iPad App:
    [x] PencilKit canvas with full tool palette
    [x] Region selection (lasso) and export to PNG
    [x] Send drawing to Claude (send_multimodal)
    [x] Repo graph view with force-directed layout
    [x] Tap to inspect, long-press to scope context
    [x] Split-view layout: scratchpad | conversation | graph (adaptive)
    [x] Bonjour server discovery
    [x] Local persistence (SwiftData) for canvases and history

  Protocol:
    [x] send_multimodal
    [x] upload_image_start / upload_image_end (if needed)
    [x] request_repo_graph / repo_graph / repo_graph_delta
    [x] scope_context / context_scoped
```

### Phase 3: Multi-Instance, Review, Polish (Weeks 8-12)

**Goal:** Multiple concurrent Claude Code instances.  Diff review workflow.
Git integration.  Security hardening.

```
Deliverables:
  Mac Server:
    [x] Multi-instance management (up to 5 concurrent)
    [x] Per-instance cost tracking and budget enforcement
    [x] Git diff generation for change review
    [x] Pairing / shared secret auth
    [x] TLS (self-signed cert)
    [x] Instance resume on crash

  iPad App:
    [x] Instance switcher UI (tab bar or sidebar)
    [x] Diff review sheet with approve/reject
    [x] Git branch indicator on repo graph
    [x] Cost dashboard
    [x] Annotation layers on PencilKit (user vs. Claude)
    [x] Keyboard shortcuts (external keyboard support)
    [x] Dark mode, Dynamic Type, accessibility

  Protocol:
    [x] pending_changes / approve_change / reject_change
    [x] kill_instance / instance_killed
    [x] Full auth handshake with shared secret
```


## 8. Key Technical Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Claude Code CLI protocol changes between versions | High | Pin to minimum version; parse stdout defensively; version negotiation in handshake |
| Large repo graphs overwhelm iPad rendering | Medium | Limit initial depth to 4 levels; lazy-load deeper nodes on expand; cap at 2000 visible nodes |
| PencilKit image too large for base64 transfer | Low | Downscale to 1024px max edge before export; compress as JPEG for photographic content, PNG for line art |
| WebSocket drops on network switch (WiFi -> WiFi) | Medium | Auto-reconnect with exponential backoff; re-sync state on reconnect via handshake replay |
| Claude Code process hangs or becomes unresponsive | Medium | Watchdog timer per turn (configurable, default 120s); force kill and respawn with --resume |
| Multiple iPad clients cause race conditions | Low (Phase 3) | MVP is single-client; Phase 3 adds optimistic locking on instance ownership |
| stdin/stdout buffer blocking on large messages | Medium | Use line-buffered writes; flush stdin after each message; drain stdout continuously in a dedicated async reader |


## 9. Performance Budgets

| Metric | Target |
|---|---|
| Time from "Send" tap to first streamed token visible | < 2 seconds (network + Claude API latency) |
| WebSocket round-trip latency (local network) | < 5 ms |
| Repo graph initial render (500 files) | < 500 ms |
| Repo graph delta update | < 16 ms (single frame) |
| PencilKit export to PNG (full canvas) | < 200 ms |
| Image base64 encoding + WebSocket send (300 KB) | < 100 ms |
| Memory usage (iPad app, active session) | < 150 MB |
| Memory usage (Mac server, 3 instances) | < 200 MB (excluding Claude Code child processes) |


## 10. Open Questions

1. **Permission mode:** Should the iPad app let users toggle between
   `default` (interactive approval) and `dangerously-skip-permissions`?
   The diff review workflow in Phase 3 implies `default` mode, where
   Claude Code requests permission for destructive operations.  But in
   `--print` mode, permission prompts go to stdin -- the relay server
   would need to intercept and forward these to the iPad.  Investigate
   whether `--permission-mode default` in print mode actually blocks on
   stdin for permission.

2. **Session continuity across server restarts:** Claude Code stores
   sessions on disk (~/.claude/).  The relay server can persist instance
   metadata and offer "resume previous session" on restart.  Worth
   implementing in Phase 2 or Phase 3?

3. **Collaborative editing:** If two iPads connect to the same server and
   the same instance, whose prompts take priority?  Phase 3 concern, but
   the protocol should be designed to not preclude this.  The `handshake`
   message includes `deviceName` for this reason.

4. **Audio input:** Claude Code does not natively support audio, but the
   iPad app could use Speech framework to transcribe voice to text before
   sending.  Worth adding as a Phase 3 feature?


## Appendix A: Claude Code CLI Quick Reference

Verified against Claude Code v2.1.77.

```
# One-shot text prompt, JSON result
echo "question" | claude -p --output-format json

# Streaming bidirectional JSON (the core integration mode)
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --verbose \
  --include-partial-messages \
  --session-id <uuid>

# Input message format (write to stdin, one JSON per line):
{"type":"user","message":{"role":"user","content":"text prompt"}}

# Multimodal input (text + image):
{"type":"user","message":{"role":"user","content":[
  {"type":"text","text":"describe this"},
  {"type":"image","source":{"type":"base64","media_type":"image/png","data":"..."}}
]}}

# Output events (read from stdout, one JSON per line):
{"type":"system","subtype":"init",...}           # Session started
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"text":"..."}}}
{"type":"assistant","message":{...}}             # Full message
{"type":"result","subtype":"success",...}         # Turn complete

# Resume a previous session:
claude -p --resume <session-id> --output-format stream-json --verbose
```


## Appendix B: Full System Topology (ASCII)

```
+=====================================================================+
||                        iPad (iPadOS 17+)                          ||
||                                                                   ||
||  +-------------------+  +------------------+  +----------------+  ||
||  |   ScratchpadView  |  | ConversationView |  | RepoGraphView  |  ||
||  |   (PencilKit)     |  | (message list)   |  | (Canvas API)   |  ||
||  |                   |  |                  |  |                |  ||
||  |  [draw] [lasso]   |  | [streaming text] |  | [tree/graph]   |  ||
||  |  [send to claude] |  | [tool use cards] |  | [tap to scope] |  ||
||  +--------+----------+  +--------+---------+  +-------+--------+  ||
||           |                      |                     |          ||
||           v                      v                     v          ||
||  +--------------------------------------------------------+      ||
||  |              ConnectionService (WebSocket)              |      ||
||  |  URLSessionWebSocketTask  |  NWBrowser (Bonjour)       |      ||
||  +----------------------------+---------------------------+      ||
||                               |                                   ||
+================================|====================================+
                                 | wss:// (or ws://)
                                 | port 9160
                                 |
+=================================|====================================+
||                        Mac (macOS 14+)                            ||
||                               |                                   ||
||  +----------------------------v---------------------------+       ||
||  |              WebSocket Server (ws)                     |       ||
||  |  MessageRouter  |  BonjourAdvertiser  |  SharedSecret  |       ||
||  +----------------+----------+---------------------------+       ||
||                   |          |                                     ||
||          +--------v---+  +---v-----------+                        ||
||          | Instance   |  | Repo          |                        ||
||          | Manager    |  | Analysis      |                        ||
||          |            |  |               |                        ||
||          | +--------+ |  | RepoScanner   |                        ||
||          | | CC #1  | |  | FileWatcher   |                        ||
||          | | stdin/  | |  | GitIntegration|                        ||
||          | | stdout  | |  | GraphBuilder  |                        ||
||          | +--------+ |  +-------+-------+                        ||
||          | +--------+ |          |                                 ||
||          | | CC #2  | |          v                                 ||
||          | +--------+ |  +---------------+                        ||
||          | +--------+ |  | File System   |                        ||
||          | | CC #3  | |  | /path/to/repo |                        ||
||          | +--------+ |  +---------------+                        ||
||          +------------+                                           ||
||                                                                   ||
+=====================================================================+
```
