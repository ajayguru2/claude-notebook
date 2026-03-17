import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { InstanceManager, type InstanceManagerEvents } from './InstanceManager.js';
import type { ClaudeInstance } from './ClaudeInstance.js';

// ─── Mock ClaudeInstance ──────────────────────────────────────────────

function createMockInstance(instanceId: string): ClaudeInstance {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  return {
    instanceId,
    sessionId: `session-${instanceId}`,
    state: 'starting' as const,
    totalCostUsd: 0,
    currentTurnId: null,
    start: mock(function (this: { state: string }) {
      this.state = 'ready';
      const cbs = listeners.get('stateChange');
      if (cbs) for (const cb of cbs) cb('ready');
    }),
    sendPrompt: mock(function (this: { state: string; currentTurnId: string | null }, turnId: string, _content: string) {
      this.state = 'busy';
      this.currentTurnId = turnId;
    }),
    sendMultimodal: mock(),
    kill: mock(function (this: { state: string }) {
      this.state = 'dead';
      const cbs = listeners.get('stateChange');
      if (cbs) for (const cb of cbs) cb('dead');
    }),
    dispose: mock(function (this: { state: string }) {
      this.state = 'dead';
    }),
    on: mock((event: string, cb: (...args: unknown[]) => void) => {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event)!.push(cb);
    }),
    off: mock(),
    removeAllListeners: mock(),
    emit: mock((event: string, ...args: unknown[]) => {
      const cbs = listeners.get(event);
      if (cbs) for (const cb of cbs) cb(...args);
    }),
  } as unknown as ClaudeInstance;
}

// ─── Tests ────────────────────────────────────────────────────────────

describe('InstanceManager', () => {
  let manager: InstanceManager;
  let createdInstances: ClaudeInstance[];
  let factory: ReturnType<typeof mock>;

  beforeEach(() => {
    createdInstances = [];
    factory = mock((opts: { instanceId: string }) => {
      const mock = createMockInstance(opts.instanceId);
      createdInstances.push(mock);
      return mock;
    });
    manager = new InstanceManager({ maxInstances: 5 }, factory);
  });

  afterEach(() => {
    manager.disposeAll();
  });

  describe('launch()', () => {
    it('creates and starts a new instance', () => {
      const id = manager.launch({ cwd: '/tmp/project' });
      expect(id).toBeDefined();
      expect(createdInstances).toHaveLength(1);
      expect(createdInstances[0]!.start).toHaveBeenCalledTimes(1);
    });

    it('returns a valid UUID', () => {
      const id = manager.launch({ cwd: '/tmp' });
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      );
    });

    it('launches multiple instances', () => {
      const id1 = manager.launch({ cwd: '/tmp/a' });
      const id2 = manager.launch({ cwd: '/tmp/b' });
      expect(id1).not.toBe(id2);
      expect(createdInstances).toHaveLength(2);
    });

    it('throws when max instances exceeded', () => {
      const mgr = new InstanceManager({ maxInstances: 2 }, factory);
      mgr.launch({ cwd: '/tmp/a' });
      mgr.launch({ cwd: '/tmp/b' });
      expect(() => mgr.launch({ cwd: '/tmp/c' })).toThrow('Maximum instances');
      mgr.disposeAll();
    });
  });

  describe('getInstance()', () => {
    it('returns the instance by ID', () => {
      const id = manager.launch({ cwd: '/tmp' });
      const inst = manager.getInstance(id);
      expect(inst).toBeDefined();
      expect(inst!.instanceId).toBe(id);
    });

    it('returns undefined for unknown ID', () => {
      const inst = manager.getInstance('nonexistent-id');
      expect(inst).toBeUndefined();
    });
  });

  describe('kill()', () => {
    it('kills a running instance', () => {
      const id = manager.launch({ cwd: '/tmp' });
      manager.kill(id);
      expect(createdInstances[0]!.dispose).toHaveBeenCalledTimes(1);
    });

    it('removes the instance from the map after kill', () => {
      const id = manager.launch({ cwd: '/tmp' });
      manager.kill(id);
      expect(manager.getInstance(id)).toBeUndefined();
    });

    it('throws for unknown instance ID', () => {
      expect(() => manager.kill('nonexistent')).toThrow('not found');
    });
  });

  describe('getStatus()', () => {
    it('returns status for a running instance', () => {
      const id = manager.launch({ cwd: '/tmp' });
      const status = manager.getStatus(id);
      expect(status).toBeDefined();
      expect(status!.instanceId).toBe(id);
      expect(status!.state).toBe('ready');
    });

    it('returns undefined for unknown ID', () => {
      expect(manager.getStatus('nope')).toBeUndefined();
    });
  });

  describe('listInstances()', () => {
    it('returns empty array initially', () => {
      expect(manager.listInstances()).toHaveLength(0);
    });

    it('returns all launched instances', () => {
      manager.launch({ cwd: '/tmp/a' });
      manager.launch({ cwd: '/tmp/b' });
      expect(manager.listInstances()).toHaveLength(2);
    });

    it('excludes killed instances', () => {
      const id1 = manager.launch({ cwd: '/tmp/a' });
      manager.launch({ cwd: '/tmp/b' });
      manager.kill(id1);
      expect(manager.listInstances()).toHaveLength(1);
    });
  });

  describe('sendPrompt()', () => {
    it('forwards prompt to the correct instance', () => {
      const id = manager.launch({ cwd: '/tmp' });
      manager.sendPrompt(id, 'turn-1', 'hello');
      expect(createdInstances[0]!.sendPrompt).toHaveBeenCalledWith('turn-1', 'hello');
    });

    it('throws for unknown instance', () => {
      expect(() => manager.sendPrompt('nope', 't', 'hi')).toThrow('not found');
    });
  });

  describe('disposeAll()', () => {
    it('disposes all instances', () => {
      manager.launch({ cwd: '/tmp/a' });
      manager.launch({ cwd: '/tmp/b' });
      manager.disposeAll();
      expect(createdInstances[0]!.dispose).toHaveBeenCalled();
      expect(createdInstances[1]!.dispose).toHaveBeenCalled();
      expect(manager.listInstances()).toHaveLength(0);
    });

    it('is safe to call multiple times', () => {
      manager.launch({ cwd: '/tmp' });
      manager.disposeAll();
      expect(() => manager.disposeAll()).not.toThrow();
    });
  });
});
