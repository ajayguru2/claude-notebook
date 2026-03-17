import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { EventEmitter } from 'node:events';
import { Writable, Readable } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { ClaudeInstance, type ClaudeInstanceOptions } from './ClaudeInstance.js';

// ─── Mock child_process ───────────────────────────────────────────────

function createMockProcess(): {
  process: ChildProcess;
  stdinChunks: string[];
  emitStdout: (data: string) => void;
  emitExit: (code: number) => void;
} {
  const stdinChunks: string[] = [];
  const emitter = new EventEmitter();
  const stdout = new Readable({
    read() { /* no-op: we push data manually */ },
  });
  const stderr = new Readable({
    read() { /* no-op */ },
  });
  const stdin = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      stdinChunks.push(chunk.toString('utf-8'));
      callback();
    },
  });

  const proc = Object.assign(emitter, {
    stdin,
    stdout,
    stderr,
    pid: 12345,
    killed: false,
    exitCode: null,
    signalCode: null,
    connected: true,
    kill: mock(() => {
      (proc as Record<string, unknown>).killed = true;
      emitter.emit('exit', 0, null);
      return true;
    }),
    ref: mock(() => {}),
    unref: mock(() => {}),
    disconnect: mock(() => {}),
    send: mock(() => {}),
    [Symbol.dispose]: mock(() => {}),
  }) as unknown as ChildProcess;

  return {
    process: proc,
    stdinChunks,
    emitStdout: (data: string) => stdout.emit('data', Buffer.from(data, 'utf-8')),
    emitExit: (code: number) => emitter.emit('exit', code, null),
  };
}

// ─── Tests ────────────────────────────────────────────────────────────

describe('ClaudeInstance', () => {
  const defaultOptions: ClaudeInstanceOptions = {
    instanceId: '550e8400-e29b-41d4-a716-446655440000',
    sessionId: '660e8400-e29b-41d4-a716-446655440000',
    cwd: '/Users/dev/project',
  };

  let mockProc: ReturnType<typeof createMockProcess>;
  let spawnFn: ReturnType<typeof vi.fn>;
  let instance: ClaudeInstance;

  beforeEach(() => {
    mockProc = createMockProcess();
    spawnFn = mock(() => mockProc.process);
  });

  afterEach(() => {
    instance?.dispose();
  });

  function createInstance(opts?: Partial<ClaudeInstanceOptions>): ClaudeInstance {
    instance = new ClaudeInstance({ ...defaultOptions, ...opts }, spawnFn);
    return instance;
  }

  describe('construction', () => {
    it('creates an instance with starting state', () => {
      const inst = createInstance();
      expect(inst.instanceId).toBe(defaultOptions.instanceId);
      expect(inst.sessionId).toBe(defaultOptions.sessionId);
      expect(inst.state).toBe('starting');
    });
  });

  describe('start()', () => {
    it('spawns claude with correct base args', () => {
      const inst = createInstance();
      inst.start();

      expect(spawnFn).toHaveBeenCalledTimes(1);
      const [cmd, args] = spawnFn.mock.calls[0]!;
      expect(cmd).toBe('claude');
      expect(args).toContain('-p');
      expect(args).toContain('--input-format');
      expect(args).toContain('stream-json');
      expect(args).toContain('--output-format');
      expect(args).toContain('stream-json');
      expect(args).toContain('--verbose');
      expect(args).toContain('--session-id');
      expect(args).toContain(defaultOptions.sessionId);
    });

    it('includes --add-dir for scoped directories', () => {
      const inst = createInstance({ scopedDirs: ['src/auth', 'src/models'] });
      inst.start();

      const args = spawnFn.mock.calls[0]![1] as string[];
      expect(args).toContain('--add-dir');
      // Should have two --add-dir flags
      const addDirIndices = args
        .map((a, i) => (a === '--add-dir' ? i : -1))
        .filter((i) => i !== -1);
      expect(addDirIndices).toHaveLength(2);
    });

    it('includes --max-budget-usd when specified', () => {
      const inst = createInstance({ maxBudgetUsd: 5.0 });
      inst.start();

      const args = spawnFn.mock.calls[0]![1] as string[];
      expect(args).toContain('--max-budget-usd');
      expect(args).toContain('5');
    });

    it('sets cwd on the spawned process', () => {
      const inst = createInstance();
      inst.start();

      const spawnOpts = spawnFn.mock.calls[0]![2] as { cwd: string };
      expect(spawnOpts.cwd).toBe(defaultOptions.cwd);
    });

    it('throws if started twice', () => {
      const inst = createInstance();
      inst.start();
      expect(() => inst.start()).toThrow('already started');
    });

    it('marks the instance ready once the process is spawned', () => {
      const inst = createInstance();
      inst.start();

      expect(inst.state).toBe('ready');
    });
  });

  describe('state transitions', () => {
    it('transitions to busy when a prompt is sent', () => {
      const inst = createInstance();
      inst.start();

      inst.sendPrompt('turn-1', 'hello');
      expect(inst.state).toBe('busy');
    });

    it('transitions to ready on result event', () => {
      const inst = createInstance();
      inst.start();
      inst.sendPrompt('turn-1', 'hello');

      mockProc.emitStdout(
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          cost_usd: 0.001,
          duration_ms: 500,
          is_error: false,
          num_turns: 1,
          session_id: 'abc',
          usage: { input_tokens: 100, output_tokens: 50 },
        }) + '\n'
      );

      expect(inst.state).toBe('ready');
    });

    it('does not override busy with ready on system/init', () => {
      const inst = createInstance();
      inst.start();
      // Send prompt while starting (triggers init from CLI)
      inst.sendPrompt('turn-1', 'hello');
      expect(inst.state).toBe('busy');

      // system/init arrives — should NOT transition to ready
      mockProc.emitStdout('{"type":"system","subtype":"init","session_id":"abc"}\n');
      expect(inst.state).toBe('busy');
    });

    it('transitions to dead on process exit', () => {
      const inst = createInstance();
      inst.start();

      // Simulate process exit by emitting exit event
      (mockProc.process as EventEmitter).emit('exit', 0, null);
      expect(inst.state).toBe('dead');
    });
  });

  describe('sendPrompt()', () => {
    it('writes JSON to stdin', () => {
      const inst = createInstance();
      inst.start();

      inst.sendPrompt('turn-1', 'Fix the bug');
      expect(mockProc.stdinChunks).toHaveLength(1);

      const parsed = JSON.parse(mockProc.stdinChunks[0]!);
      expect(parsed.type).toBe('user');
      expect(parsed.message.content).toBe('Fix the bug');
    });

    it('allows sending immediately after startup before system/init arrives', () => {
      const inst = createInstance();
      inst.start();
      expect(() => inst.sendPrompt('turn-1', 'hello')).not.toThrow();
      expect(inst.state).toBe('busy');
      expect(mockProc.stdinChunks).toHaveLength(1);
    });

    it('throws if instance is dead', () => {
      const inst = createInstance();
      inst.start();
      inst.kill();
      expect(() => inst.sendPrompt('turn-1', 'hello')).toThrow('not ready');
    });

    it('throws if instance is already busy', () => {
      const inst = createInstance();
      inst.start();

      inst.sendPrompt('turn-1', 'first');
      expect(() => inst.sendPrompt('turn-2', 'second')).toThrow('busy');
    });
  });

  describe('event forwarding', () => {
    it('emits streamDelta on content_block_delta', () => {
      const deltas: Array<{ blockIndex: number; text: string }> = [];
      const inst = createInstance();
      inst.on('streamDelta', (d: { blockIndex: number; text: string }) => deltas.push(d));
      inst.start();
      inst.sendPrompt('turn-1', 'hello');

      mockProc.emitStdout(
        JSON.stringify({
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'Hi there' },
          },
        }) + '\n'
      );

      expect(deltas).toHaveLength(1);
      expect(deltas[0]!.text).toBe('Hi there');
      expect(deltas[0]!.blockIndex).toBe(0);
    });

    it('emits turnComplete on result event', () => {
      const completions: Array<{ costUsd: number }> = [];
      const inst = createInstance();
      inst.on('turnComplete', (c: { costUsd: number }) => completions.push(c));
      inst.start();
      inst.sendPrompt('turn-1', 'hello');

      mockProc.emitStdout(
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          cost_usd: 0.005,
          duration_ms: 3000,
          is_error: false,
          num_turns: 1,
          session_id: 'abc',
          usage: { input_tokens: 200, output_tokens: 100 },
        }) + '\n'
      );

      expect(completions).toHaveLength(1);
      expect(completions[0]!.costUsd).toBe(0.005);
    });

    it('prefers total_cost_usd from Claude CLI result events', () => {
      const completions: Array<{ costUsd: number }> = [];
      const inst = createInstance();
      inst.on('turnComplete', (c: { costUsd: number }) => completions.push(c));
      inst.start();
      inst.sendPrompt('turn-1', 'hello');

      mockProc.emitStdout(
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          total_cost_usd: 0.06948,
          duration_ms: 3000,
          is_error: false,
          num_turns: 1,
          session_id: 'abc',
          usage: { input_tokens: 200, output_tokens: 100 },
        }) + '\n'
      );

      expect(completions).toHaveLength(1);
      expect(completions[0]!.costUsd).toBeCloseTo(0.06948, 5);
      expect(inst.totalCostUsd).toBeCloseTo(0.06948, 5);
    });
  });

  describe('kill()', () => {
    it('kills the child process', () => {
      const inst = createInstance();
      inst.start();
      inst.kill();

      expect(mockProc.process.kill).toHaveBeenCalledWith('SIGTERM');
    });

    it('transitions state to dead', () => {
      const inst = createInstance();
      inst.start();
      inst.kill();

      expect(inst.state).toBe('dead');
    });

    it('is idempotent (no error on double kill)', () => {
      const inst = createInstance();
      inst.start();
      inst.kill();
      expect(() => inst.kill()).not.toThrow();
    });
  });

  describe('cost tracking', () => {
    it('accumulates cost across turns', () => {
      const inst = createInstance();
      inst.start();

      // Turn 1
      inst.sendPrompt('t1', 'hello');
      mockProc.emitStdout(
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          cost_usd: 0.003,
          duration_ms: 500,
          is_error: false,
          num_turns: 1,
          session_id: 'abc',
          usage: { input_tokens: 100, output_tokens: 50 },
        }) + '\n'
      );

      // Turn 2
      inst.sendPrompt('t2', 'again');
      mockProc.emitStdout(
        JSON.stringify({
          type: 'result',
          subtype: 'success',
          cost_usd: 0.005,
          duration_ms: 800,
          is_error: false,
          num_turns: 2,
          session_id: 'abc',
          usage: { input_tokens: 200, output_tokens: 100 },
        }) + '\n'
      );

      expect(inst.totalCostUsd).toBeCloseTo(0.008);
    });
  });

  describe('dispose()', () => {
    it('kills the process and cleans up', () => {
      const inst = createInstance();
      inst.start();
      inst.dispose();
      expect(inst.state).toBe('dead');
    });
  });
});
