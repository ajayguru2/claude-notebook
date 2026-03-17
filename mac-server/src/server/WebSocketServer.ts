import type { Server, ServerWebSocket } from 'bun';

// ─── Types ────────────────────────────────────────────────────────────

export interface OutboundMessage {
  type: string;
  requestId?: string | undefined;
  seq?: number | undefined;
  timestamp: number;
  payload: Record<string, unknown>;
}

export interface WebSocketServerConfig {
  port: number;
  onMessage: (raw: string, clientId: string) => OutboundMessage | null;
  onConnect?: (clientId: string) => void;
  onDisconnect?: (clientId: string) => void;
}

interface WSData {
  clientId: string;
}

/**
 * WebSocket server for Claude Notebook, built on Bun.serve().
 * Manages client connections and message routing.
 */
export class NotebookWebSocketServer {
  private server: Server<WSData> | null = null;
  private readonly clients = new Map<string, ServerWebSocket<WSData>>();
  private readonly config: WebSocketServerConfig;
  private seqCounter = 0;

  constructor(config: WebSocketServerConfig) {
    this.config = config;
  }

  /**
   * Start the Bun WebSocket server.
   */
  start(): void {
    this.server = Bun.serve<WSData>({
      port: this.config.port,

      fetch: (req, server) => {
        const url = new URL(req.url);
        if (url.pathname === '/ws') {
          const clientId = crypto.randomUUID();
          const upgraded = server.upgrade(req, { data: { clientId } });
          if (!upgraded) {
            return new Response('WebSocket upgrade failed', { status: 400 });
          }
          return undefined;
        }
        return new Response('Claude Notebook Server', { status: 200 });
      },

      websocket: {
        open: (ws) => {
          const clientId = ws.data.clientId;
          this.clients.set(clientId, ws);
          this.config.onConnect?.(clientId);
        },

        message: (ws, message) => {
          const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
          const errorResponse = this.config.onMessage(raw, ws.data.clientId);
          if (errorResponse) {
            ws.send(JSON.stringify(errorResponse));
          }
        },

        close: (ws) => {
          const clientId = ws.data.clientId;
          this.clients.delete(clientId);
          this.config.onDisconnect?.(clientId);
        },
      },
    });
  }

  /**
   * Stop the server and close all connections.
   */
  stop(): void {
    if (!this.server) return;

    for (const [id, ws] of this.clients) {
      ws.close(1001, 'Server shutting down');
      this.clients.delete(id);
    }

    this.server.stop();
    this.server = null;
  }

  /**
   * Broadcast a message to all connected clients.
   */
  broadcast(message: OutboundMessage): void {
    const data = JSON.stringify(message);
    for (const ws of this.clients.values()) {
      ws.send(data);
    }
  }

  /**
   * Send a message to a specific client.
   * @throws {Error} if client not found
   */
  sendTo(clientId: string, message: OutboundMessage): void {
    const ws = this.clients.get(clientId);
    if (!ws) {
      throw new Error(`Client ${clientId} not found or not connected`);
    }
    ws.send(JSON.stringify(message));
  }

  /**
   * Get all connected client IDs.
   */
  getClientIds(): string[] {
    return [...this.clients.keys()];
  }

  /**
   * Get the number of connected clients.
   */
  get clientCount(): number {
    return this.clients.size;
  }

  /**
   * Get the next sequence number for server-initiated messages.
   */
  nextSeq(): number {
    return ++this.seqCounter;
  }
}
