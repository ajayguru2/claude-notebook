# Claude Notebook

## Project Overview
A two-component system: an iPad app (SwiftUI/PencilKit) serving as a scratchpad-first interface for Claude Code, connected to a Mac relay server (Node.js/TypeScript) that manages Claude Code CLI instances over local network WebSocket.

## Architecture
- **mac-server/** — Bun/TypeScript relay server. Spawns Claude Code CLI instances via `child_process`, serves repo graph, bridges iPad ↔ Claude Code via Bun.serve() WebSocket on port 9160.
- **ClaudeNotebook/** — iPad SwiftUI app. PencilKit infinite canvas (scratchpad) + interactive repo graph. Connects to Mac server via WebSocket.

## Development Philosophy

### TDD — Non-Negotiable
- **Tests are written BEFORE implementation.** No exceptions.
- Red → Green → Refactor. Every feature starts with a failing test.
- Unit tests for all business logic, integration tests for cross-boundary flows.
- No PR merges without passing tests. No skipping tests to "fix later."
- Test file naming: `*.test.ts` (server), `*Tests.swift` (iPad).
- Aim for >90% code coverage on business logic. 100% on protocol handling.

### Quality Standards — Military Grade
- **Zero tolerance for unhandled errors.** Every error path must be explicitly handled.
- **Every WebSocket message is validated** at both ends (zod on server, Codable + validation on iPad).
- **No force unwraps** in Swift. No `any` types in TypeScript (use `unknown` + narrowing).
- **All network communication must handle disconnection, reconnection, and message ordering.**
- **Timeouts on every async operation.** No infinite waits.
- **Graceful degradation.** If the Mac disconnects, the iPad canvas keeps working offline.
- **Security:** Shared-secret auth on WebSocket. TLS in Phase 3. No secrets in code.
- **Logging:** Structured logging at every boundary (WebSocket in/out, Claude Code stdin/stdout, instance lifecycle). Log levels: error, warn, info, debug.
- **Resource cleanup:** Every spawned process must be killed on server shutdown. Every WebSocket must be closed cleanly. No resource leaks.

### Code Standards

#### TypeScript (Mac Server — Bun Runtime)
- Strict mode (`"strict": true` in tsconfig).
- No `any`. No `as` casts unless proven safe with a comment explaining why.
- Prefer `readonly` properties. Prefer `const` over `let`.
- All public functions have JSDoc with `@throws` documentation.
- Error handling: custom error classes extending `Error`, never throw strings.
- Async: always use async/await, never raw callbacks. Handle promise rejections.
- Testing: `bun:test`. Mocks via `mock()`. No real Claude Code processes in unit tests.
- WebSocket: Use `Bun.serve()` built-in WebSocket, NOT the `ws` package.
- UUIDs: Use `crypto.randomUUID()`, NOT the `uuid` package.
- Running: `bun run src/index.ts` — no compilation step needed.

#### Swift (iPad App)
- Swift 6 strict concurrency (`StrictConcurrency` enabled).
- No force unwraps (`!`), no `try!`, no `as!`.
- All `@Observable` classes are `@MainActor` isolated.
- Use `Task` with proper cancellation handling.
- Testing: XCTest. Use protocols for dependency injection in tests.
- SwiftLint enforced.

### Git Conventions
- Conventional commits: `feat:`, `fix:`, `test:`, `refactor:`, `docs:`, `chore:`
- Branch naming: `feat/<name>`, `fix/<name>`, `test/<name>`
- Every commit must have passing tests.

### File Organization
- One concern per file. No god files.
- Group by feature, not by type.
- Tests live alongside source: `src/claude/ClaudeInstance.ts` → `src/claude/ClaudeInstance.test.ts`

## Key Technical Details

### Claude Code CLI Integration
```bash
claude -p \
  --input-format stream-json \
  --output-format stream-json \
  --verbose \
  --include-partial-messages \
  --session-id <uuid>
```

### stdin (send messages):
```json
{"type":"user","message":{"role":"user","content":"..."}}
```

### stdout (receive events):
- `system/init` → instance ready
- `stream_event/content_block_delta` → token streaming
- `result/success` → turn complete

### WebSocket Port: 9160
### Bonjour Service: `_claude-notebook._tcp`

## Current Phase: Phase 1 — Foundation
Focus: Text-only pipeline. Mac server ↔ iPad over WebSocket. Single Claude Code instance. No canvas, no graph yet.
