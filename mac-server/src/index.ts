import { InstanceManager } from './claude/InstanceManager.js';
import { MessageRouter, type ValidatedMessage } from './server/MessageRouter.js';
import { NotebookWebSocketServer } from './server/WebSocketServer.js';
import { BonjourAdvertiser } from './server/BonjourAdvertiser.js';
import { DirectoryScanner } from './repo/DirectoryScanner.js';
import { MESSAGE_TYPES, type LaunchInstancePayload, type KillInstancePayload, type SendPromptPayload, type SendMultimodalPayload, type BrowseDirectoryPayload } from './protocol/types.js';

// ─── Configuration ───────────────────────────────────────────────────

const PORT = parseInt(process.env['PORT'] ?? '9160', 10);
const MAX_INSTANCES = parseInt(process.env['MAX_INSTANCES'] ?? '5', 10);

// ─── Core Services ───────────────────────────────────────────────────

const instanceManager = new InstanceManager({ maxInstances: MAX_INSTANCES });
const directoryScanner = new DirectoryScanner();

// ─── Sequence Counter ────────────────────────────────────────────────

let seqCounter = 0;
function nextSeq(): number {
  return ++seqCounter;
}

// ─── WebSocket Server ────────────────────────────────────────────────

const wsServer = new NotebookWebSocketServer({
  port: PORT,
  onMessage: (raw, _clientId) => {
    return router.route(raw);
  },
  onConnect: (clientId) => {
    console.log(`[ws] Client connected: ${clientId}`);

    // Send current instance list
    const instances = instanceManager.listInstances();
    wsServer.sendTo(clientId, {
      type: 'instance_list',
      seq: nextSeq(),
      timestamp: Date.now(),
      payload: { instances },
    });

    // Send suggested repos
    directoryScanner.findSuggestedRepos().then((repos) => {
      wsServer.sendTo(clientId, {
        type: MESSAGE_TYPES.SUGGESTED_REPOS,
        seq: nextSeq(),
        timestamp: Date.now(),
        payload: { repos },
      });
    }).catch((err) => {
      console.error('[server] Failed to scan repos:', err);
    });
  },
  onDisconnect: (clientId) => {
    console.log(`[ws] Client disconnected: ${clientId}`);
  },
});

// ─── Message Handlers ────────────────────────────────────────────────

function handleLaunchInstance(msg: ValidatedMessage): void {
  const payload = msg.payload as LaunchInstancePayload;
  const instanceId = instanceManager.launch({
    cwd: payload.cwd,
    scopedDirs: payload.scopedDirs,
    model: payload.model,
    systemPrompt: payload.systemPrompt,
    maxBudgetUsd: payload.maxBudgetUsd,
    permissionMode: payload.permissionMode,
  });

  const status = instanceManager.getStatus(instanceId);
  if (!status) {
    throw new Error('Failed to get status for newly launched instance');
  }

  wsServer.broadcast({
    type: MESSAGE_TYPES.INSTANCE_LAUNCHED,
    requestId: msg.requestId,
    timestamp: Date.now(),
    payload: {
      instanceId,
      sessionId: status.sessionId,
      cwd: payload.cwd,
      state: status.state,
    },
  });
}

function handleKillInstance(msg: ValidatedMessage): void {
  const payload = msg.payload as KillInstancePayload;
  const status = instanceManager.getStatus(payload.instanceId);
  const finalCost = status?.totalCostUsd ?? 0;

  instanceManager.kill(payload.instanceId);

  wsServer.broadcast({
    type: MESSAGE_TYPES.INSTANCE_KILLED,
    requestId: msg.requestId,
    timestamp: Date.now(),
    payload: {
      instanceId: payload.instanceId,
      finalCostUsd: finalCost,
    },
  });
}

function handleSendPrompt(msg: ValidatedMessage): void {
  const payload = msg.payload as SendPromptPayload;
  instanceManager.sendPrompt(payload.instanceId, payload.turnId, payload.content);
}

function handleSendMultimodal(msg: ValidatedMessage): void {
  const payload = msg.payload as SendMultimodalPayload;
  instanceManager.sendMultimodal(payload.instanceId, payload.turnId, payload.content);
}

function handleBrowseDirectory(msg: ValidatedMessage): void {
  const payload = msg.payload as BrowseDirectoryPayload;
  directoryScanner.listDirectory(payload.path).then((entries) => {
    wsServer.broadcast({
      type: MESSAGE_TYPES.DIRECTORY_LISTING,
      requestId: msg.requestId,
      timestamp: Date.now(),
      payload: { path: payload.path, entries },
    });
  }).catch((err) => {
    wsServer.broadcast({
      type: MESSAGE_TYPES.ERROR,
      requestId: msg.requestId,
      timestamp: Date.now(),
      payload: { code: 'BROWSE_ERROR', message: (err as Error).message },
    });
  });
}

// ─── Router ──────────────────────────────────────────────────────────

const router = new MessageRouter({
  [MESSAGE_TYPES.LAUNCH_INSTANCE]: handleLaunchInstance,
  [MESSAGE_TYPES.KILL_INSTANCE]: handleKillInstance,
  [MESSAGE_TYPES.SEND_PROMPT]: handleSendPrompt,
  [MESSAGE_TYPES.SEND_MULTIMODAL]: handleSendMultimodal,
  [MESSAGE_TYPES.BROWSE_DIRECTORY]: handleBrowseDirectory,
});

// ─── Event Forwarding ────────────────────────────────────────────────

instanceManager.on('streamDelta', (instanceId: string, delta: { blockIndex: number; blockType: string; text: string }) => {
  wsServer.broadcast({
    type: MESSAGE_TYPES.STREAM_DELTA,
    seq: nextSeq(),
    timestamp: Date.now(),
    payload: {
      instanceId,
      turnId: instanceManager.getStatus(instanceId)?.currentTurnId ?? '',
      blockIndex: delta.blockIndex,
      blockType: delta.blockType,
      delta: delta.text,
    },
  });
});

instanceManager.on('toolUse', (instanceId: string, event: { blockIndex: number; toolName: string; toolInput: Record<string, unknown> }) => {
  wsServer.broadcast({
    type: MESSAGE_TYPES.STREAM_TOOL_USE,
    seq: nextSeq(),
    timestamp: Date.now(),
    payload: {
      instanceId,
      turnId: instanceManager.getStatus(instanceId)?.currentTurnId ?? '',
      blockIndex: event.blockIndex,
      toolName: event.toolName,
      toolInput: event.toolInput,
    },
  });
});

instanceManager.on('turnComplete', (instanceId: string, result: { costUsd: number; durationMs: number; inputTokens: number; outputTokens: number; stopReason: string }) => {
  wsServer.broadcast({
    type: MESSAGE_TYPES.TURN_COMPLETE,
    seq: nextSeq(),
    timestamp: Date.now(),
    payload: {
      instanceId,
      turnId: '',
      costUsd: result.costUsd,
      durationMs: result.durationMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      stopReason: result.stopReason,
    },
  });
});

instanceManager.on('instanceStateChange', (instanceId: string, state: string) => {
  const status = instanceManager.getStatus(instanceId);
  wsServer.broadcast({
    type: MESSAGE_TYPES.INSTANCE_STATUS,
    seq: nextSeq(),
    timestamp: Date.now(),
    payload: {
      instanceId,
      state,
      currentTurnId: status?.currentTurnId ?? null,
      totalCostUsd: status?.totalCostUsd ?? 0,
    },
  });
});

instanceManager.on('error', (instanceId: string | null, error: Error) => {
  console.error(`[instance] Error${instanceId ? ` (${instanceId})` : ''}:`, error.message);
  wsServer.broadcast({
    type: MESSAGE_TYPES.ERROR,
    seq: nextSeq(),
    timestamp: Date.now(),
    payload: {
      instanceId: instanceId ?? undefined,
      code: 'INSTANCE_ERROR',
      message: error.message,
    },
  });
});

// ─── Startup ─────────────────────────────────────────────────────────

async function main(): Promise<void> {
  wsServer.start();
  console.log(`[server] Claude Notebook relay server listening on ws://localhost:${PORT}/ws`);
  console.log(`[server] Max instances: ${MAX_INSTANCES}`);

  // Advertise via Bonjour so iPads can auto-discover
  const bonjour = new BonjourAdvertiser(PORT);
  bonjour.publish();

  // Graceful shutdown
  const shutdown = () => {
    console.log('\n[server] Shutting down...');
    bonjour.unpublish();
    instanceManager.disposeAll();
    wsServer.stop();
    console.log('[server] Goodbye.');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[server] Fatal error:', err);
  process.exit(1);
});
