# Claude Notebook: Context Management System Design

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Repo Graph Generation](#2-repo-graph-generation)
3. [Graph Data Model](#3-graph-data-model)
4. [Context Scoping](#4-context-scoping)
5. [Global vs Scoped Context](#5-global-vs-scoped-context)
6. [Live Updates](#6-live-updates)
7. [Multi-Instance Contexts](#7-multi-instance-contexts)
8. [Context Indicators](#8-context-indicators)
9. [iPad-Mac Protocol](#9-ipad-mac-protocol)
10. [Appendix: ASCII Flow Diagrams](#10-appendix-ascii-flow-diagrams)

---

## 1. System Overview

### Architecture Summary

```
+-------------------------------+          WebSocket / mDNS         +-------------------------------+
|         iPad App              | <===============================> |         Mac Server             |
|                               |                                   |                               |
|  +-------------------------+  |                                   |  +-------------------------+  |
|  | Graph Renderer (Metal)  |  |                                   |  | Repo Analyzer Service   |  |
|  +-------------------------+  |                                   |  +-------------------------+  |
|  | Context Manager (local) |  |                                   |  | Graph Builder           |  |
|  +-------------------------+  |                                   |  +-------------------------+  |
|  | Instance Coordinator    |  |                                   |  | Claude Code Supervisor  |  |
|  +-------------------------+  |                                   |  +-------------------------+  |
|                               |                                   |  | File Watcher (FSEvents) |  |
+-------------------------------+                                   +-------------------------------+
```

The system is split across two devices:

- **Mac Server**: Owns the repo, runs Claude Code CLI instances, parses the repo into a graph, watches for file changes.
- **iPad App**: Renders the graph, lets the user select context scopes, and dispatches commands to Claude Code instances via the Mac server.

The Mac server is the single source of truth for the repo graph. The iPad holds a local replica of the graph for rendering and interaction, kept in sync via a persistent WebSocket connection.

---

## 2. Repo Graph Generation

### 2.1 The Three-Pass Pipeline

The Mac server builds the component graph through three sequential passes, each adding a richer layer of information.

#### Pass 1: Filesystem Walk (structural skeleton)

- Recursive walk of the repo root, respecting `.gitignore` and a configurable exclusion list (`node_modules`, `.git`, `build/`, `dist/`, `__pycache__`, etc.).
- Produces **directory nodes** and **file nodes** with basic metadata (path, size, modification time, extension).
- Establishes **containment edges** (parent directory -> child).
- Implementation: Use the system `readdir` with `FileManager` on macOS, or a thin wrapper around `find`. This pass must complete in under 2 seconds for repos up to 100k files.

#### Pass 2: Language-Aware Dependency Analysis (semantic edges)

For each file, apply a language-specific analyzer:

| Language       | Strategy                         | Tool / Library              |
|----------------|----------------------------------|-----------------------------|
| Swift          | Parse `import` statements        | SwiftSyntax (AST)          |
| TypeScript/JS  | Parse `import`/`require`         | tree-sitter-typescript      |
| Python         | Parse `import`/`from...import`   | tree-sitter-python          |
| Rust           | Parse `use`/`mod`                | tree-sitter-rust            |
| Go             | Parse `import`                   | tree-sitter-go              |
| C/C++          | Parse `#include`                 | tree-sitter-c / cpp         |
| Generic        | Regex-based import extraction    | Built-in fallback           |

This pass produces **import edges** between file nodes, resolved to actual file paths where possible (using the language's module resolution algorithm — e.g., Node's `require.resolve` logic, Python's `sys.path` logic).

**Why tree-sitter?** It provides incremental parsing (critical for live updates), handles syntax errors gracefully, and supports every major language via a unified C API. It avoids the weight of full compiler toolchains.

#### Pass 3: Component Detection (the key differentiator)

This is what elevates the graph from a file tree to a **component graph**. A "component" is a logical unit of functionality that may span multiple files. Detection strategies:

1. **Convention-based grouping**: Recognize framework patterns:
   - A Swift file + XIB/Storyboard in the same directory = a "View Component"
   - A `__init__.py` + sibling modules = a "Python Package"
   - A directory containing `index.ts` = a "Module Entry Point"
   - A directory with `Cargo.toml` or `Package.swift` = a "Package"
   - A directory with `package.json` = an "NPM Package"

2. **Cohesion analysis**: Files in the same directory that import each other heavily are grouped into a single component. Metric: if >60% of a directory's internal files have mutual imports, the directory is promoted to a "Cohesive Component."

3. **Boundary detection**: Files that are imported by many files outside their directory are marked as "boundary files" (public API surface). Files imported only within their directory are "internal."

4. **Manifest-driven**: If the repo has explicit module boundaries (workspaces in `package.json`, targets in `Package.swift`, crates in a Cargo workspace), those are used directly as authoritative component boundaries.

The result: each directory can be annotated as a **component** with a `component_type` field, and the graph gains **component-level dependency edges** (Component A depends on Component B).

### 2.2 Performance Budget

| Pass   | Target Time (50k file repo) | Cacheable? |
|--------|-----------------------------|------------|
| Pass 1 | < 1s                        | Yes (mtime)|
| Pass 2 | < 5s                        | Yes (per-file hash) |
| Pass 3 | < 1s (derived from Pass 2)  | Yes (invalidated by Pass 2 changes) |

Total cold-start: under 7 seconds. Incremental update on file change: under 200ms (re-parse only changed files in Pass 2, recompute affected components in Pass 3).

### 2.3 Caching

The graph is serialized to a `.claude-notebook/graph-cache.json` file in the repo root (gitignored). On startup, the server checks if the cache exists and validates it against current file mtimes. Cache hits skip Pass 2 for unchanged files.

---

## 3. Graph Data Model

### 3.1 Node Types

```
GraphNode
  |
  +-- DirectoryNode
  |     Fields:
  |       id:              string (SHA-256 of absolute path, truncated to 16 hex chars)
  |       path:            string (repo-relative, e.g., "src/components/auth")
  |       name:            string (basename, e.g., "auth")
  |       node_type:       "directory"
  |       component_type:  string | null  ("swift_package", "npm_package", "python_package",
  |                                        "cohesive_module", "workspace", null)
  |       child_count:     int (direct children only)
  |       deep_file_count: int (recursive file count)
  |       total_size:      int (bytes, recursive)
  |       dominant_language: string | null (language with most LOC in subtree)
  |       boundary_files:  string[] (repo-relative paths of public API files)
  |       is_collapsed:    bool (UI state, not persisted on Mac)
  |
  +-- FileNode
        Fields:
          id:              string (same hashing scheme)
          path:            string (repo-relative)
          name:            string (basename with extension)
          node_type:       "file"
          language:        string | null ("swift", "typescript", "python", ...)
          size:            int (bytes)
          line_count:      int
          last_modified:   ISO 8601 timestamp
          symbols:         SymbolSummary (see below)
          is_boundary:     bool (true if imported from outside parent directory)
          is_entry_point:  bool (true if named index.*, main.*, App.*, etc.)
          content_hash:    string (SHA-256 of file content, for cache invalidation)
```

### 3.2 SymbolSummary (lightweight, not full AST)

```
SymbolSummary
  exports:       string[]   (exported symbol names — functions, classes, types)
  export_count:  int
  import_count:  int        (number of import statements)
  complexity:    "low" | "medium" | "high"  (heuristic based on line count + nesting depth)
```

The symbol summary is intentionally shallow. Full AST data is not stored in the graph — it would be too large to transmit to the iPad. If Claude Code needs detailed symbol information, it can read the file directly.

### 3.3 Edge Types

```
Edge
  |
  +-- ContainmentEdge
  |     source:  DirectoryNode.id
  |     target:  GraphNode.id (child file or subdirectory)
  |     type:    "contains"
  |
  +-- ImportEdge
  |     source:  FileNode.id (the file that imports)
  |     target:  FileNode.id (the file being imported)
  |     type:    "imports"
  |     symbols: string[] | null (specific imported symbols, if resolvable)
  |     is_type_only: bool (e.g., TypeScript `import type`)
  |
  +-- ComponentDependencyEdge
        source:  DirectoryNode.id (component that depends)
        target:  DirectoryNode.id (component being depended upon)
        type:    "component_depends_on"
        weight:  int (number of individual import edges aggregated)
```

### 3.4 Full Graph Envelope

```
RepoGraph
  repo_root:       string (absolute path on Mac)
  repo_name:       string (basename of repo root)
  generated_at:    ISO 8601 timestamp
  version:         int (monotonically increasing, used for sync)
  nodes:           Map<string, GraphNode>   (id -> node)
  edges:           Edge[]
  statistics:
    total_files:      int
    total_directories: int
    total_components:  int
    total_lines:      int
    languages:        Map<string, int>  (language -> file count)
```

### 3.5 Why This Model?

- **Nodes carry enough metadata for rendering** without fetching file contents. The iPad can render a node's size as a visual weight, its language as a color, its boundary status as a border style.
- **Edges are typed** so the iPad can show/hide layers (containment only, imports only, component dependencies only).
- **Component detection** makes the graph navigable at a higher level — users see "Auth Module" rather than 47 individual files.
- **IDs are deterministic** (hash of path) so incremental updates can target specific nodes without requiring the iPad to re-index.

---

## 4. Context Scoping

### 4.1 What Happens When the User Selects a Folder

The user taps a directory node (or component) on the iPad graph. Here is the exact sequence:

```
STEP 1: iPad sends ScopeContext request to Mac
        {
          action: "scope_context",
          instance_id: "inst_01",
          target_node_id: "a3f8c912deadbeef",
          options: {
            include_dependencies: true,
            depth: "full"      // "shallow" | "full" | "auto"
          }
        }

STEP 2: Mac server computes the Context Bundle (see 4.2)

STEP 3: Mac server responds with ContextManifest (see 4.3)
        iPad renders context indicators (see Section 8)

STEP 4: Mac server configures the Claude Code instance
        - Sets working directory to the selected folder
        - Writes a context preamble into the Claude Code session
```

### 4.2 Context Bundle Computation (Mac-side)

When a folder is selected, the Mac builds a **Context Bundle** — the set of information that will be provided to Claude Code. The bundle has three tiers:

```
Context Bundle
  |
  +-- Tier 1: Structural Context (always included)
  |     - Directory tree of the selected folder (paths + file types)
  |     - Component metadata for the selected folder
  |     - Total: typically 500-2000 tokens
  |
  +-- Tier 2: File Contents (token-budgeted)
  |     - Contents of files within the selected folder
  |     - Priority order:
  |         1. Entry point files (index.*, main.*, mod.rs, __init__.py)
  |         2. Boundary files (imported from outside)
  |         3. Files sorted by import count descending (most-imported first)
  |         4. Remaining files sorted by size ascending (small files first)
  |     - Total: up to the scoped context budget (see Section 5)
  |
  +-- Tier 3: Dependency Context (included if requested & budget allows)
        - For each external dependency of the scoped folder:
            - The boundary file's exported symbols (not full contents)
            - One-line summary of what the dependency provides
        - Total: typically 1000-5000 tokens
```

### 4.3 Context Manifest (returned to iPad)

```
ContextManifest
  instance_id:      string
  scope_node_id:    string
  scope_path:       string
  token_usage:
    structural:     int
    file_contents:  int
    dependencies:   int
    global:         int
    total:          int
    budget:         int
  included_files:   FileContextEntry[]
  excluded_files:   FileExclusionEntry[]    (files that didn't fit in budget)
  dependency_summaries: DependencySummary[]
```

```
FileContextEntry
  path:             string
  tier:             1 | 2 | 3
  token_count:      int
  inclusion_reason: "entry_point" | "boundary" | "high_import_count" | "small_file" | "dependency"
  truncated:        bool (true if file was too large and was truncated)

FileExclusionEntry
  path:             string
  token_count:      int
  exclusion_reason: "budget_exceeded" | "binary_file" | "generated_file" | "too_large"
```

### 4.4 How Context Is Delivered to Claude Code

Claude Code CLI accepts input via stdin and reads files on demand. The Mac server does NOT pre-load all file contents into the Claude Code prompt. Instead:

1. **System prompt injection**: The Mac server starts (or reconfigures) the Claude Code instance with a system prompt preamble:

```
You are working in the context of: src/components/auth/
This directory contains 12 files (8 TypeScript, 2 JSON, 2 CSS).
It is the "Auth Module" component.

Directory structure:
  src/components/auth/
    index.ts          (entry point, exports: AuthProvider, useAuth, AuthGuard)
    AuthProvider.tsx   (main component, 145 lines)
    useAuth.ts         (hook, 67 lines)
    AuthGuard.tsx      (route guard, 89 lines)
    types.ts           (type definitions, 34 lines)
    api/
      login.ts         (API call, 56 lines)
      logout.ts        (API call, 23 lines)
      refresh.ts       (API call, 45 lines)
    __tests__/
      AuthProvider.test.tsx
      useAuth.test.ts
    auth.module.css
    constants.ts       (12 lines)

External dependencies of this module:
  - src/lib/http-client/ -> provides: httpGet, httpPost (HTTP utilities)
  - src/store/user/     -> provides: UserState, setUser (user state management)
  - src/config/         -> provides: AUTH_CONFIG (configuration constants)

Key files have been pre-loaded for your reference.
```

2. **Pre-loaded files**: The Tier 2 files (within token budget) are appended to the context as file content blocks. Claude Code can then read additional files on demand using its built-in file reading tools.

3. **Working directory**: The Claude Code instance's `cwd` is set to the selected folder so that relative paths in tool calls resolve correctly.

---

## 5. Global vs Scoped Context

### 5.1 Token Budget Architecture

```
Total Context Window: 200,000 tokens (Claude's context limit)
                      (configurable — the system adapts to the model's limit)

  +---------------------------------------------------------------+
  |  Reserved for Conversation History        ~60,000 tokens      |
  +---------------------------------------------------------------+
  |  Reserved for Claude Code System Prompt   ~5,000 tokens       |
  +---------------------------------------------------------------+
  |  Global Context (always present)          ~15,000 tokens      |
  +---------------------------------------------------------------+
  |  Scoped Context (changes per selection)   ~80,000 tokens      |
  +---------------------------------------------------------------+
  |  Headroom (for tool results, responses)   ~40,000 tokens      |
  +---------------------------------------------------------------+
```

### 5.2 Global Context (always present, all instances)

Global context is computed once at repo load and updated only when relevant files change.

| Content                        | Typical Size   | Update Trigger          |
|-------------------------------|----------------|-------------------------|
| Repo-level README (truncated) | 1,000-3,000 t  | File change             |
| Package manifest summary      | 500-1,500 t    | File change             |
| (package.json, Cargo.toml)    |                |                         |
| Top-level directory structure  | 500-1,000 t    | Any file add/delete     |
| CI/CD config summary          | 200-500 t      | File change             |
| .editorconfig / tsconfig      | 200-500 t      | File change             |
| Component graph summary       | 1,000-3,000 t  | Graph rebuild           |
| (list of components + edges)  |                |                         |
| Active user instructions      | 500-2,000 t    | User edits              |
| (CLAUDE.md or equivalent)     |                |                         |
| **Total**                     | **~5,000-12,000 t** |                    |

### 5.3 Scoped Context (changes per folder selection)

This is the Context Bundle from Section 4.2, consuming up to the scoped budget.

**Budget allocation algorithm:**

```
scoped_budget = total_window
              - conversation_history_tokens
              - system_prompt_tokens
              - global_context_tokens
              - headroom

For each file in priority order (Section 4.2):
    file_tokens = estimate_tokens(file_contents)
    if running_total + file_tokens <= scoped_budget:
        include file
        running_total += file_tokens
    elif file_tokens > 10000 and running_total + 3000 <= scoped_budget:
        include truncated file (first 3000 tokens + "... truncated ...")
        running_total += 3000
    else:
        exclude file (record reason: "budget_exceeded")
```

**Token estimation**: Use a fast approximation (chars / 3.5 for English code) during bundle computation. Exact tokenization is too slow for interactive use.

### 5.4 Context Eviction on Re-scope

When the user selects a different folder:
1. The entire scoped context is discarded.
2. A new Context Bundle is computed for the new folder.
3. The Claude Code instance receives a context reset message (new system prompt preamble).
4. Conversation history is preserved but the model is told: "Context has changed from `src/auth/` to `src/payments/`. Previous file references may no longer be in scope."

This is a **hard switch**, not an additive expansion. The rationale: token budgets are finite, and mixing two unrelated scopes dilutes both. If the user needs cross-scope work, they should use two Claude Code instances (Section 7).

---

## 6. Live Updates

### 6.1 File Watching Architecture

```
+------------------+       +-----------------+       +----------------+
| FSEvents (macOS) | ----> | Debounce Buffer | ----> | Graph Updater  |
| (kernel-level)   |       | (200ms window)  |       | (incremental)  |
+------------------+       +-----------------+       +----------------+
                                                            |
                                              +-------------+-------------+
                                              |                           |
                                    +------------------+       +-------------------+
                                    | WebSocket Push   |       | Instance Notifier |
                                    | (to iPad)        |       | (to Claude Code)  |
                                    +------------------+       +-------------------+
```

### 6.2 FSEvents Integration

macOS FSEvents API provides efficient, kernel-level file watching. The Mac server registers a single FSEvents stream on the repo root with these settings:

- `kFSEventStreamCreateFlagFileEvents`: Per-file granularity (not just directory-level).
- `kFSEventStreamCreateFlagUseCFTypes`: For Swift integration.
- Latency: 0.2 seconds (debounce window).

### 6.3 Incremental Graph Update

When file changes are detected:

```
1. Classify each change:
     - CREATED:  New file or directory
     - MODIFIED: Existing file content changed
     - DELETED:  File or directory removed
     - RENAMED:  File or directory moved (FSEvents provides old+new path)

2. For CREATED files:
     a. Create new FileNode (Pass 1 metadata)
     b. Run Pass 2 (dependency analysis) on the new file
     c. Add new edges
     d. Recompute component status for parent directory (Pass 3)

3. For MODIFIED files:
     a. Update FileNode metadata (size, mtime, line_count, content_hash)
     b. Re-run Pass 2 ONLY if content_hash changed
     c. Diff old vs new edges; add/remove as needed
     d. Recompute component status if edge changes affect boundaries

4. For DELETED files:
     a. Remove FileNode and all edges referencing it
     b. Recompute component status for parent directory

5. For RENAMED files:
     a. Update FileNode path and id
     b. Update all edges referencing old id
     c. Recompute component status for both old and new parent directories

6. Increment graph version number
7. Emit GraphDelta to iPad (see 6.4)
8. Notify affected Claude Code instances (see 6.5)
```

### 6.4 GraphDelta (pushed to iPad)

Rather than re-sending the full graph, the server pushes a delta:

```
GraphDelta
  version:          int (new version number)
  previous_version: int (version this delta applies to)
  timestamp:        ISO 8601
  changes:
    nodes_added:    GraphNode[]
    nodes_updated:  GraphNode[]     (full replacement of changed nodes)
    nodes_removed:  string[]        (node IDs)
    edges_added:    Edge[]
    edges_removed:  Edge[]          (identified by source+target+type tuple)
  affected_scopes:  string[]        (node IDs of components whose context may have changed)
```

If the iPad's local version doesn't match `previous_version` (missed a delta), it requests a full graph re-sync.

### 6.5 Instance Notification

If a file change falls within an active Claude Code instance's scope:

- **Change made BY Claude Code**: No notification needed (Claude Code already knows).
- **Change made externally** (user edited in Xcode, git pull, etc.): The Mac server sends a lightweight notification to the Claude Code instance:

```
"[System] File changed externally: src/auth/useAuth.ts (modified, +5/-2 lines).
 The file is within your current scope. Use your file reading tools to see the updated content."
```

This avoids re-injecting the full file into context, saving tokens. Claude Code can read the file on demand if it needs the updated content.

---

## 7. Multi-Instance Contexts

### 7.1 Instance Model

Each Claude Code instance is an independent process managed by the Mac server's **Claude Code Supervisor**.

```
InstanceState
  instance_id:      string ("inst_01", "inst_02", ...)
  pid:              int (OS process ID of the Claude Code CLI process)
  status:           "initializing" | "ready" | "busy" | "error" | "terminated"
  scope:
    node_id:        string (scoped directory node)
    path:           string
  context_manifest: ContextManifest
  conversation_id:  string (for conversation continuity)
  created_at:       ISO 8601
  last_active:      ISO 8601
  color:            string (hex color, for UI differentiation)
  label:            string (user-assigned or auto-generated, e.g., "Auth Work")
```

### 7.2 Instance Lifecycle

```
                    User taps "New Instance"
                           |
                           v
               +------------------------+
               |   INITIALIZING         |
               |   - Spawn CLI process  |
               |   - Inject global ctx  |
               +------------------------+
                           |
                    User selects scope
                           |
                           v
               +------------------------+
               |   READY                |
               |   - Scoped context set |
               |   - Awaiting user input|
               +------------------------+
                           |
                    User sends message
                           |
                           v
               +------------------------+
               |   BUSY                 |
               |   - Processing request |
               |   - May edit files     |
               +------------------------+
                           |
                    Response received
                           |
                           v
                       READY (loop)
                           |
                    User closes instance
                           |
                           v
               +------------------------+
               |   TERMINATED           |
               |   - CLI process killed |
               |   - Conversation saved |
               +------------------------+
```

### 7.3 Overlapping Contexts

Contexts CAN overlap. Two instances can be scoped to the same folder, or one instance's scope can be a subdirectory of another's. This is by design — it enables workflows like:

- Instance A: scoped to `src/auth/` — working on a new feature
- Instance B: scoped to `src/auth/__tests__/` — writing tests for that feature
- Instance C: scoped to `src/` — doing a broad refactor

**Conflict handling:**

Overlapping scopes introduce the risk of conflicting edits. The system handles this with an **optimistic concurrency** model:

1. **No locking**: Files are never locked. Any instance can read/write any file (Claude Code's own tools handle file I/O).

2. **Change notification**: When Instance A modifies a file that is within Instance B's scope, Instance B receives a notification (Section 6.5). This is detected by the File Watcher, which cross-references the change source (which CLI PID wrote it) against all active instance scopes.

3. **Conflict detection UI**: The iPad shows a visual indicator on the graph when two instances have overlapping scopes. If both instances modify the same file within a short window (< 30 seconds), the iPad displays a conflict warning:

```
  "Instances 'Auth Work' and 'Auth Tests' both modified src/auth/types.ts
   in the last 30 seconds. Review for conflicts?"
```

4. **No automatic merge**: The system does not attempt to merge conflicting changes. The user resolves conflicts manually, possibly by asking one of the instances to review and reconcile.

### 7.4 Resource Limits

- **Maximum instances**: 5 concurrent (configurable). Each Claude Code CLI process consumes ~200MB RAM + API call costs.
- **Shared global context**: Computed once, shared across all instances (read-only). Each instance gets its own copy of the global context in its prompt, but the Mac server computes it only once.
- **Instance parking**: Instances idle for > 15 minutes are "parked" — the CLI process is kept alive but conversation history is compressed (older messages summarized). This frees token budget for future messages while preserving continuity.

---

## 8. Context Indicators

### 8.1 Visual Language on the Graph

The iPad graph uses a layered visual system to communicate context state:

```
+-------------------------------------------------------------------+
|                         GRAPH VIEWPORT                             |
|                                                                    |
|    [ src/ ]                                                        |
|      |                                                             |
|      +-- [ components/ ]                                           |
|      |     |                                                       |
|      |     +-- [[ auth/ ]]  <-- SCOPED (Instance 1, blue)         |
|      |     |     |              Bold border, blue tint fill        |
|      |     |     +-- index.ts        * (in context, filled dot)   |
|      |     |     +-- AuthProvider.tsx * (in context, filled dot)   |
|      |     |     +-- useAuth.ts      * (in context, filled dot)   |
|      |     |     +-- types.ts        o (in context, truncated)    |
|      |     |     +-- api/            * (in context, all files)    |
|      |     |     +-- __tests__/      * (in context, all files)    |
|      |     |                                                       |
|      |     +-- [[ payments/ ]]  <-- SCOPED (Instance 2, green)    |
|      |     |     |                  Bold border, green tint fill   |
|      |     |     +-- ...                                           |
|      |     |                                                       |
|      |     +-- [ dashboard/ ]   <-- not scoped (default style)    |
|      |           |                  Thin border, no fill           |
|      |           +-- ...                                           |
|      |                                                             |
|      +-- [ lib/ ]                                                  |
|      |     |                                                       |
|      |     +-- [ http-client/ ]  <-- DEPENDENCY of auth            |
|      |           |                   Dashed border, blue tint      |
|      |           +-- index.ts    ~ (dependency context, ring)      |
|      |                                                             |
|      +-- [ store/ ]                                                |
|            |                                                       |
|            +-- [ user/ ]         <-- DEPENDENCY of auth            |
|                  |                   Dashed border, blue tint      |
|                  +-- index.ts    ~ (dependency context, ring)      |
|                                                                    |
+-------------------------------------------------------------------+
|  INSTANCE BAR:                                                     |
|  [1. Auth Work (blue)]  [2. Payments (green)]  [+ New Instance]   |
+-------------------------------------------------------------------+
```

### 8.2 Node Visual States

| State              | Border       | Fill          | File Indicator | Meaning                                    |
|--------------------|--------------|---------------|----------------|--------------------------------------------|
| Default            | Thin, gray   | None          | (none)         | Not in any active context                  |
| Scoped (primary)   | Bold, color  | Light tint    | Filled dot     | In the selected instance's context         |
| In context (full)  | Normal, color| Very light    | Filled dot     | File contents fully loaded in context      |
| In context (trunc) | Normal, color| Very light    | Half dot       | File contents truncated due to budget      |
| Excluded           | Normal, color| Striped       | X mark         | In scope but excluded (binary, too large)  |
| Dependency         | Dashed, color| Very faint    | Ring           | Outside scope but included as dependency   |
| Global             | Normal, gold | None          | Star           | Part of global context (README, config)    |
| Overlap            | Double border| Gradient      | (instance dots)| In scope of multiple instances             |
| Modified           | Pulsing      | (unchanged)   | (unchanged)    | Recently modified (fades after 5s)         |

### 8.3 Context Sidebar

When the user taps a scoped folder, a sidebar slides in showing:

```
+-------------------------------+
| CONTEXT: src/auth/            |
| Instance: Auth Work (blue)    |
+-------------------------------+
| TOKEN BUDGET                  |
| [===========------] 68%      |
| 54,200 / 80,000 tokens       |
+-------------------------------+
| INCLUDED FILES (8)            |
| * index.ts          1,200 t   |
| * AuthProvider.tsx   4,800 t   |
| * useAuth.ts         2,100 t   |
| o types.ts           1,500 t   |  <-- tap to see truncation point
| * api/login.ts       1,800 t   |
| * api/logout.ts        700 t   |
| * api/refresh.ts     1,400 t   |
| * constants.ts         400 t   |
+-------------------------------+
| EXCLUDED FILES (4)            |
| x auth.module.css   (binary)  |
| x *.test.tsx        (budget)  |
+-------------------------------+
| DEPENDENCIES (3)              |
| ~ lib/http-client   2,100 t   |
| ~ store/user         1,800 t   |
| ~ config/            900 t    |
+-------------------------------+
| GLOBAL CONTEXT       8,200 t  |
+-------------------------------+
```

### 8.4 Interactive Context Adjustments

From the context sidebar, users can:

- **Pin a file**: Force-include a file that was excluded due to budget. This bumps lower-priority files out.
- **Unpin a file**: Force-exclude a file to free up budget for others.
- **Expand dependency context**: Tap a dependency to include its full file contents instead of just the symbol summary.
- **Toggle test files**: Quick toggle to include/exclude test files from context.

Each adjustment triggers a Context Bundle recomputation and a context update to the Claude Code instance.

---

## 9. iPad-Mac Protocol

### 9.1 Transport Layer

- **Discovery**: The Mac server advertises itself via Bonjour (mDNS) on the local network. Service type: `_claude-notebook._tcp`. The iPad app discovers available servers automatically.
- **Connection**: WebSocket over TLS (wss://). The Mac server runs an HTTPS server with a self-signed certificate. The iPad trusts the certificate after the user confirms a one-time pairing code (6-digit code displayed on both devices).
- **Authentication**: After pairing, the devices exchange a shared secret (stored in Keychain on both sides). All subsequent connections authenticate via HMAC of the WebSocket handshake.
- **Reconnection**: If the WebSocket drops, the iPad reconnects automatically. It sends its last known graph version; the Mac responds with either a delta or a full graph if too many versions have elapsed.

### 9.2 Message Protocol

All messages are JSON over WebSocket. Every message has a common envelope:

```
{
  "msg_id":    "uuid-v4",
  "type":      "request" | "response" | "event",
  "timestamp": "ISO 8601",
  "payload":   { ... }
}
```

For request/response pairs, responses include `"in_reply_to": "original-msg_id"`.

### 9.3 Message Catalog

#### iPad -> Mac (Requests)

| Message Type               | Payload                                          | Response                     |
|----------------------------|--------------------------------------------------|------------------------------|
| `get_full_graph`           | `{ version?: int }`                              | `full_graph` or `graph_delta`|
| `scope_context`            | `{ instance_id, node_id, options }`              | `context_manifest`           |
| `adjust_context`           | `{ instance_id, pin?, unpin?, toggle_tests? }`   | `context_manifest`           |
| `create_instance`          | `{ label?, color? }`                             | `instance_created`           |
| `terminate_instance`       | `{ instance_id }`                                | `instance_terminated`        |
| `send_message`             | `{ instance_id, message: string }`               | (streamed via events)        |
| `cancel_request`           | `{ instance_id }`                                | `request_cancelled`          |
| `get_file_contents`        | `{ path }`                                       | `file_contents`              |
| `get_instance_list`        | `{}`                                              | `instance_list`              |

#### Mac -> iPad (Events, unsolicited)

| Event Type                 | Payload                                          | Trigger                      |
|----------------------------|--------------------------------------------------|------------------------------|
| `graph_delta`              | `GraphDelta`                                     | File change detected         |
| `instance_status_changed`  | `{ instance_id, new_status }`                    | CLI state change             |
| `instance_output`          | `{ instance_id, chunk: string, done: bool }`     | Claude Code streaming output |
| `context_invalidated`      | `{ instance_id, reason, affected_files[] }`      | External file change in scope|
| `conflict_warning`         | `{ instances[], file_path, timestamps[] }`       | Overlapping edit detected    |
| `server_status`            | `{ cpu_percent, memory_mb, active_instances }`   | Every 10 seconds             |

### 9.4 Streaming Protocol for Claude Code Output

Claude Code output is streamed token-by-token to the iPad:

```
Mac -> iPad:
  { type: "event", payload: { event: "instance_output", instance_id: "inst_01",
    chunk: "Let me ", done: false } }
  { type: "event", payload: { event: "instance_output", instance_id: "inst_01",
    chunk: "analyze the ", done: false } }
  { type: "event", payload: { event: "instance_output", instance_id: "inst_01",
    chunk: "AuthProvider...", done: false } }
  ...
  { type: "event", payload: { event: "instance_output", instance_id: "inst_01",
    chunk: "", done: true, tool_uses: [...] } }
```

When Claude Code uses a tool (reads a file, edits a file), the Mac sends a structured tool-use event:

```
  { type: "event", payload: { event: "instance_output", instance_id: "inst_01",
    tool_use: { tool: "edit_file", path: "src/auth/useAuth.ts",
                status: "completed", summary: "Added error handling to login flow" },
    done: false } }
```

This lets the iPad show real-time tool use in the UI and flash the corresponding node on the graph.

---

## 10. Appendix: ASCII Flow Diagrams

### 10.1 End-to-End: User Selects a Folder

```
iPad                              Mac Server                          Claude Code CLI
 |                                    |                                    |
 |  1. scope_context(inst_01,         |                                    |
 |     node="src/auth/")              |                                    |
 |  --------------------------------> |                                    |
 |                                    |                                    |
 |                                    |  2. Compute Context Bundle         |
 |                                    |     a. Gather files in src/auth/   |
 |                                    |     b. Resolve dependencies        |
 |                                    |     c. Prioritize files            |
 |                                    |     d. Allocate token budget       |
 |                                    |     e. Read file contents          |
 |                                    |     f. Build system preamble       |
 |                                    |                                    |
 |                                    |  3. Configure CLI instance         |
 |                                    |  --------------------------------> |
 |                                    |     - Set cwd to src/auth/         |
 |                                    |     - Inject system preamble       |
 |                                    |     - Pre-load tier 2 files        |
 |                                    |                                    |
 |                                    |  4. CLI acknowledges               |
 |                                    |  <-------------------------------- |
 |                                    |                                    |
 |  5. context_manifest               |                                    |
 |  <-------------------------------- |                                    |
 |                                    |                                    |
 |  6. Render context indicators      |                                    |
 |     on graph                       |                                    |
 |                                    |                                    |
```

### 10.2 End-to-End: Claude Code Edits a File

```
iPad                              Mac Server                          Claude Code CLI
 |                                    |                                    |
 |                                    |     1. Claude Code writes to       |
 |                                    |        src/auth/useAuth.ts         |
 |                                    |  <-------------------------------- |
 |                                    |                                    |
 |                                    |  2. FSEvents fires                 |
 |                                    |     - Identify source: inst_01 PID |
 |                                    |     - File is within inst_01 scope |
 |                                    |       (no notification to inst_01) |
 |                                    |                                    |
 |                                    |  3. Check other instances:         |
 |                                    |     - inst_02 scope: src/payments/ |
 |                                    |       (not affected, skip)         |
 |                                    |                                    |
 |                                    |  4. Incremental graph update       |
 |                                    |     - Update FileNode metadata     |
 |                                    |     - Re-parse imports (if changed)|
 |                                    |     - Recompute component edges    |
 |                                    |     - Increment graph version      |
 |                                    |                                    |
 |  5. graph_delta                    |                                    |
 |  <-------------------------------- |                                    |
 |                                    |                                    |
 |  6. Apply delta to local graph     |                                    |
 |     - Update node visuals          |                                    |
 |     - Flash modified indicator     |                                    |
 |                                    |                                    |
```

### 10.3 End-to-End: Conflict Detection

```
iPad                              Mac Server
 |                                    |
 |                                    |  1. inst_01 writes src/auth/types.ts (t=0s)
 |                                    |  2. inst_02 writes src/auth/types.ts (t=12s)
 |                                    |
 |                                    |  3. Conflict detector:
 |                                    |     - Same file modified by 2 instances
 |                                    |     - Within 30s window
 |                                    |     - Both instances still active
 |                                    |
 |  4. conflict_warning               |
 |     { instances: [inst_01, inst_02]|
 |       file: "src/auth/types.ts"    |
 |       timestamps: [t0, t12] }      |
 |  <-------------------------------- |
 |                                    |
 |  5. iPad shows conflict badge on   |
 |     the types.ts node and a toast  |
 |     notification to the user       |
 |                                    |
```

### 10.4 Graph Data Flow (Initialization)

```
  Repo on Disk
       |
       v
  +------------------+
  | Pass 1: FS Walk  |  -----> DirectoryNodes + FileNodes + ContainmentEdges
  +------------------+
       |
       v
  +------------------+
  | Pass 2: Imports  |  -----> ImportEdges (file-to-file)
  | (tree-sitter)    |
  +------------------+
       |
       v
  +------------------+
  | Pass 3: Comps    |  -----> component_type on DirectoryNodes
  | (detection)      |         + ComponentDependencyEdges
  +------------------+
       |
       v
  RepoGraph (in memory on Mac)
       |
       +----> Serialize to .claude-notebook/graph-cache.json
       |
       +----> Send full_graph to iPad via WebSocket
              |
              v
         iPad local replica (for rendering)
```

---

## Design Decisions and Rationale

### Why not send file contents to the iPad?

The iPad only needs the graph structure for rendering. File contents are large, sensitive, and unnecessary for the visual layer. The Mac server is the only component that reads/writes file contents.

### Why tree-sitter instead of LSP?

LSP (Language Server Protocol) provides richer semantic information but requires running a language server per language, which is heavyweight. tree-sitter gives us "good enough" import resolution with incremental parsing in a single, lightweight library. If deeper semantic analysis is needed later, an LSP integration can supplement tree-sitter without replacing it.

### Why hard context switches instead of additive scoping?

Additive scoping (selecting multiple folders to merge into one context) was considered but rejected for v1. The complexity of managing merged token budgets, handling overlapping dependency contexts, and presenting a clear UI outweighed the benefits. Multi-instance support provides an alternative: users who need multiple scopes can run multiple instances. Additive scoping can be explored in v2.

### Why optimistic concurrency for multi-instance conflicts?

Pessimistic locking (preventing two instances from editing the same file) was rejected because it would require deep integration with Claude Code's tool layer and would create a poor UX (Claude Code receiving "file locked" errors mid-conversation). Optimistic concurrency with user-facing conflict warnings is simpler, less intrusive, and matches the mental model of collaborative editing (similar to Google Docs showing "someone else is editing").

### Why WebSocket instead of REST?

The iPad needs real-time streaming of Claude Code output and graph deltas. WebSocket provides bidirectional, low-latency communication. REST would require polling, which is wasteful and introduces latency. gRPC was considered but adds complexity without significant benefit for this two-device architecture.
