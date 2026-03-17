import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { ClaudeInstance, type ClaudeInstanceOptions } from './ClaudeInstance.js';
import type { ContentBlock } from './StdinWriter.js';

// ─── Types ────────────────────────────────────────────────────────────

export interface LaunchOptions {
  cwd: string;
  scopedDirs?: string[] | undefined;
  model?: string | undefined;
  systemPrompt?: string | undefined;
  maxBudgetUsd?: number | undefined;
  permissionMode?: string | undefined;
}

export interface InstanceStatus {
  instanceId: string;
  sessionId: string;
  state: string;
  currentTurnId: string | null;
  totalCostUsd: number;
}

export interface InstanceManagerEvents {
  instanceLaunched: [instanceId: string, sessionId: string];
  instanceKilled: [instanceId: string, finalCostUsd: number];
  instanceStateChange: [instanceId: string, state: string];
  streamDelta: [instanceId: string, delta: unknown];
  toolUse: [instanceId: string, event: unknown];
  turnComplete: [instanceId: string, result: unknown];
  error: [instanceId: string | null, error: Error];
}

type SpawnFn = typeof spawn;
type InstanceFactory = (options: ClaudeInstanceOptions, spawnFn: SpawnFn) => ClaudeInstance;

/**
 * Manages multiple Claude Code CLI instances.
 * Handles creation, lifecycle, and message routing.
 */
export class InstanceManager extends EventEmitter {
  private readonly instances = new Map<string, ClaudeInstance>();
  private readonly maxInstances: number;
  private readonly factory: InstanceFactory;

  constructor(
    config: { maxInstances: number },
    factory?: InstanceFactory
  ) {
    super();
    this.maxInstances = config.maxInstances;
    this.factory = factory ?? defaultInstanceFactory;
  }

  /**
   * Launch a new Claude Code instance.
   * @returns The instance ID
   * @throws {Error} if max instances exceeded
   */
  launch(options: LaunchOptions): string {
    if (this.instances.size >= this.maxInstances) {
      throw new Error(
        `Maximum instances (${this.maxInstances}) exceeded. Kill an existing instance first.`
      );
    }

    const instanceId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();

    const instanceOptions: ClaudeInstanceOptions = {
      instanceId,
      sessionId,
      cwd: options.cwd,
      scopedDirs: options.scopedDirs,
      model: options.model,
      systemPrompt: options.systemPrompt,
      maxBudgetUsd: options.maxBudgetUsd,
      permissionMode: options.permissionMode,
    };

    const instance = this.factory(instanceOptions, spawn);
    this.instances.set(instanceId, instance);
    this.wireInstanceEvents(instance);
    instance.start();

    this.emit('instanceLaunched', instanceId, sessionId);
    return instanceId;
  }

  /**
   * Get an instance by ID.
   */
  getInstance(instanceId: string): ClaudeInstance | undefined {
    return this.instances.get(instanceId);
  }

  /**
   * Kill a running instance.
   * @throws {Error} if instance not found
   */
  kill(instanceId: string): void {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      throw new Error(`Instance ${instanceId} not found`);
    }

    const finalCost = instance.totalCostUsd;
    instance.dispose();
    this.instances.delete(instanceId);
    this.emit('instanceKilled', instanceId, finalCost);
  }

  /**
   * Get status of an instance.
   */
  getStatus(instanceId: string): InstanceStatus | undefined {
    const instance = this.instances.get(instanceId);
    if (!instance) return undefined;

    return {
      instanceId: instance.instanceId,
      sessionId: instance.sessionId,
      state: instance.state,
      currentTurnId: instance.currentTurnId,
      totalCostUsd: instance.totalCostUsd,
    };
  }

  /**
   * List all active instances.
   */
  listInstances(): InstanceStatus[] {
    const statuses: InstanceStatus[] = [];
    for (const instance of this.instances.values()) {
      statuses.push({
        instanceId: instance.instanceId,
        sessionId: instance.sessionId,
        state: instance.state,
        currentTurnId: instance.currentTurnId,
        totalCostUsd: instance.totalCostUsd,
      });
    }
    return statuses;
  }

  /**
   * Send a text prompt to an instance.
   * @throws {Error} if instance not found
   */
  sendPrompt(instanceId: string, turnId: string, content: string): void {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      throw new Error(`Instance ${instanceId} not found`);
    }
    instance.sendPrompt(turnId, content);
  }

  /**
   * Send a multimodal prompt to an instance.
   * @throws {Error} if instance not found
   */
  sendMultimodal(instanceId: string, turnId: string, content: ContentBlock[]): void {
    const instance = this.instances.get(instanceId);
    if (!instance) {
      throw new Error(`Instance ${instanceId} not found`);
    }
    instance.sendMultimodal(turnId, content);
  }

  /**
   * Dispose all instances and clean up.
   */
  disposeAll(): void {
    for (const instance of this.instances.values()) {
      instance.dispose();
    }
    this.instances.clear();
  }

  // ─── Internal ───────────────────────────────────────────────────────

  private wireInstanceEvents(instance: ClaudeInstance): void {
    const id = instance.instanceId;

    instance.on('stateChange', (state: string) => {
      this.emit('instanceStateChange', id, state);
    });

    instance.on('streamDelta', (delta: unknown) => {
      this.emit('streamDelta', id, delta);
    });

    instance.on('toolUse', (event: unknown) => {
      this.emit('toolUse', id, event);
    });

    instance.on('turnComplete', (result: unknown) => {
      this.emit('turnComplete', id, result);
    });

    instance.on('error', (error: Error) => {
      this.emit('error', id, error);
    });
  }
}

function defaultInstanceFactory(
  options: ClaudeInstanceOptions,
  _spawnFn: typeof spawn
): ClaudeInstance {
  const wrappedSpawn = (
    command: string,
    args: readonly string[],
    spawnOpts: { cwd: string; stdio: readonly string[] }
  ) => spawn(command, [...args], { cwd: spawnOpts.cwd, stdio: [...spawnOpts.stdio] as ['pipe', 'pipe', 'pipe'] });

  return new ClaudeInstance(options, wrappedSpawn);
}
