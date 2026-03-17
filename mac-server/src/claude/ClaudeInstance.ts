import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { StdoutParser, type ClaudeEvent } from './StdoutParser.js';
import { StdinWriter, type ContentBlock } from './StdinWriter.js';

// ─── Types ────────────────────────────────────────────────────────────

export type InstanceState = 'starting' | 'ready' | 'busy' | 'dead' | 'error';

export interface ClaudeInstanceOptions {
  instanceId: string;
  sessionId: string;
  cwd: string;
  scopedDirs?: string[] | undefined;
  model?: string | undefined;
  systemPrompt?: string | undefined;
  maxBudgetUsd?: number | undefined;
  permissionMode?: string | undefined;
}

export interface StreamDelta {
  blockIndex: number;
  blockType: string;
  text: string;
}

export interface ToolUseEvent {
  blockIndex: number;
  toolName: string;
  toolInput: Record<string, unknown>;
}

export interface TurnResult {
  costUsd: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  stopReason: string;
}

type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { cwd: string; stdio: readonly string[] }
) => ChildProcess;

// ─── ClaudeInstance ───────────────────────────────────────────────────

export interface ClaudeInstanceEvents {
  stateChange: [state: InstanceState];
  streamDelta: [delta: StreamDelta];
  toolUse: [event: ToolUseEvent];
  turnComplete: [result: TurnResult];
  error: [error: Error];
}

/**
 * Wraps a single Claude Code CLI child process.
 * Manages lifecycle, stdin/stdout communication, and event forwarding.
 */
export class ClaudeInstance extends EventEmitter {
  readonly instanceId: string;
  readonly sessionId: string;
  private readonly options: ClaudeInstanceOptions;
  private readonly spawnFn: SpawnFn;

  private process: ChildProcess | null = null;
  private stdinWriter: StdinWriter | null = null;
  private stdoutParser: StdoutParser | null = null;

  private _state: InstanceState = 'starting';
  private _totalCostUsd = 0;
  private _currentTurnId: string | null = null;

  constructor(options: ClaudeInstanceOptions, spawnFn: SpawnFn) {
    super();
    this.instanceId = options.instanceId;
    this.sessionId = options.sessionId;
    this.options = options;
    this.spawnFn = spawnFn;
  }

  // ─── Public Getters ─────────────────────────────────────────────────

  get state(): InstanceState {
    return this._state;
  }

  get totalCostUsd(): number {
    return this._totalCostUsd;
  }

  get currentTurnId(): string | null {
    return this._currentTurnId;
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────

  /**
   * Spawn the Claude Code child process.
   * @throws {Error} if already started
   */
  start(): void {
    if (this.process !== null) {
      throw new Error('ClaudeInstance already started');
    }

    const args = this.buildArgs();
    this.process = this.spawnFn('claude', args, {
      cwd: this.options.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (!this.process.stdin || !this.process.stdout) {
      throw new Error('Failed to get stdin/stdout from spawned process');
    }

    this.stdinWriter = new StdinWriter(this.process.stdin);
    this.stdoutParser = new StdoutParser(
      (event) => this.handleEvent(event),
      (err) => this.emit('error', err)
    );

    this.process.stdout.on('data', (chunk: Buffer) => {
      this.stdoutParser?.feed(chunk.toString('utf-8'));
    });

    this.process.on('exit', (code, signal) => {
      this.stdoutParser?.flush();
      this.setState('dead');
      if (code !== 0 && code !== null) {
        this.emit('error', new Error(`Claude Code exited with code ${code}, signal ${String(signal)}`));
      }
    });

    this.process.on('error', (err) => {
      this.setState('error');
      this.emit('error', err);
    });

    // The CLI can accept the first prompt immediately after spawn. Its stream-json
    // init event only arrives after that first stdin message, so "ready" is the
    // most accurate UX state once the process is alive.
    this.setState('ready');
  }

  /**
   * Send a text prompt to this instance.
   * @throws {Error} if not ready to accept a new turn
   */
  sendPrompt(turnId: string, content: string): void {
    this.assertCanSend();
    this._currentTurnId = turnId;
    this.setState('busy');
    this.stdinWriter!.sendTextMessage(content);
  }

  /**
   * Send a multimodal prompt (text + images) to this instance.
   * @throws {Error} if not ready to accept a new turn
   */
  sendMultimodal(turnId: string, content: ContentBlock[]): void {
    this.assertCanSend();
    this._currentTurnId = turnId;
    this.setState('busy');
    this.stdinWriter!.sendMultimodalMessage(content);
  }

  /**
   * Kill the child process gracefully.
   */
  kill(): void {
    if (this._state === 'dead') {
      return;
    }
    this.process?.kill('SIGTERM');
    this.setState('dead');
  }

  /**
   * Kill and clean up all resources.
   */
  dispose(): void {
    this.kill();
    this.removeAllListeners();
    this.process = null;
    this.stdinWriter = null;
    this.stdoutParser = null;
  }

  // ─── Internal ───────────────────────────────────────────────────────

  private buildArgs(): string[] {
    const args = [
      '-p',
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--session-id', this.sessionId,
    ];

    if (this.options.model) {
      args.push('--model', this.options.model);
    }

    if (this.options.maxBudgetUsd !== undefined) {
      args.push('--max-budget-usd', String(this.options.maxBudgetUsd));
    }

    if (this.options.permissionMode) {
      args.push('--permission-mode', this.options.permissionMode);
    }

    if (this.options.scopedDirs) {
      for (const dir of this.options.scopedDirs) {
        args.push('--add-dir', dir);
      }
    }

    if (this.options.systemPrompt) {
      args.push('--append-system-prompt', this.options.systemPrompt);
    }

    return args;
  }

  private handleEvent(event: ClaudeEvent): void {
    switch (event.type) {
      case 'system':
        this.handleSystemEvent(event);
        break;
      case 'stream_event':
        this.handleStreamEvent(event);
        break;
      case 'result':
        this.handleResultEvent(event);
        break;
      case 'assistant':
        // Full assistant message — we use stream events for real-time display
        break;
      default:
        // Unknown event type — ignore silently
        break;
    }
  }

  private handleSystemEvent(event: ClaudeEvent): void {
    if (event.subtype === 'init') {
      // Claude CLI with --input-format stream-json emits system/init only after
      // the first stdin message. If we're already busy processing that message,
      // don't transition back to ready — the result event will handle that.
      if (this._state !== 'busy') {
        this.setState('ready');
      }
    }
  }

  private handleStreamEvent(event: ClaudeEvent): void {
    const inner = event.event as Record<string, unknown> | undefined;
    if (!inner) return;

    const eventType = inner.type as string;

    if (eventType === 'content_block_delta') {
      const index = inner.index as number;
      const delta = inner.delta as Record<string, unknown>;
      const deltaType = delta.type as string;

      if (deltaType === 'text_delta') {
        this.emit('streamDelta', {
          blockIndex: index,
          blockType: 'text',
          text: delta.text as string,
        });
      } else if (deltaType === 'input_json_delta') {
        this.emit('streamDelta', {
          blockIndex: index,
          blockType: 'tool_use',
          text: delta.partial_json as string,
        });
      }
    } else if (eventType === 'content_block_start') {
      const block = inner.content_block as Record<string, unknown> | undefined;
      if (block?.type === 'tool_use') {
        this.emit('toolUse', {
          blockIndex: inner.index as number,
          toolName: block.name as string,
          toolInput: {},
        });
      }
    }
  }

  private handleResultEvent(event: ClaudeEvent): void {
    const usage = event.usage as Record<string, number> | undefined;
    const costUsd = (event.total_cost_usd as number) ?? (event.cost_usd as number) ?? 0;

    this._totalCostUsd += costUsd;
    this._currentTurnId = null;

    this.emit('turnComplete', {
      costUsd,
      durationMs: (event.duration_ms as number) ?? 0,
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
      stopReason: (event.stop_reason as string) ?? 'end_turn',
    });

    if (this._state !== 'dead') {
      this.setState('ready');
    }
  }

  private setState(newState: InstanceState): void {
    if (this._state === newState) return;
    this._state = newState;
    this.emit('stateChange', newState);
  }

  private assertCanSend(): void {
    if (this._state === 'busy') {
      throw new Error(`Instance ${this.instanceId} is busy processing another turn`);
    }
    if (this._state === 'dead' || this._state === 'error') {
      throw new Error(`Instance ${this.instanceId} is not ready (state: ${this._state})`);
    }
    // Allow 'starting' and 'ready' — Claude CLI with --input-format stream-json
    // only emits system/init after the first stdin message, so the first prompt
    // must be sent while still in 'starting' state.
    if (!this.stdinWriter) {
      throw new Error(`Instance ${this.instanceId} has no stdin writer`);
    }
  }
}
