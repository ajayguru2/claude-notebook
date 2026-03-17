import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import { NotebookWebSocketServer } from './WebSocketServer.js';

const TEST_PORT = 19160;

describe('NotebookWebSocketServer', () => {
  let server: NotebookWebSocketServer;

  afterEach(async () => {
    if (server) {
      server.stop();
    }
    // Small delay to let port release
    await Bun.sleep(50);
  });

  function connectClient(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://localhost:${TEST_PORT}/ws`);
      ws.onopen = () => resolve(ws);
      ws.onerror = (e) => reject(e);
    });
  }

  function waitForMessage(ws: WebSocket): Promise<string> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timeout waiting for message')), 5000);
      ws.onmessage = (event) => {
        clearTimeout(timeout);
        resolve(typeof event.data === 'string' ? event.data : '');
      };
    });
  }

  it('starts and accepts connections', async () => {
    server = new NotebookWebSocketServer({
      port: TEST_PORT,
      onMessage: mock(() => null),
    });
    server.start();

    const client = await connectClient();
    expect(client.readyState).toBe(WebSocket.OPEN);
    client.close();
  });

  it('routes messages to onMessage handler', async () => {
    const onMessage = mock(() => null);
    server = new NotebookWebSocketServer({ port: TEST_PORT, onMessage });
    server.start();

    const client = await connectClient();
    const msg = JSON.stringify({
      type: 'launch_instance',
      requestId: '550e8400-e29b-41d4-a716-446655440000',
      timestamp: Date.now(),
      payload: { cwd: '/tmp' },
    });

    client.send(msg);
    await Bun.sleep(100);

    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage.mock.calls[0]![0]).toBe(msg);
    client.close();
  });

  it('sends error response back to client when onMessage returns error', async () => {
    const onMessage = mock(() => ({
      type: 'error' as const,
      timestamp: Date.now(),
      payload: { code: 'TEST_ERROR', message: 'Test error' },
    }));

    server = new NotebookWebSocketServer({ port: TEST_PORT, onMessage });
    server.start();

    const client = await connectClient();
    const msgPromise = waitForMessage(client);
    client.send('bad json');

    const response = await msgPromise;
    const parsed = JSON.parse(response);
    expect(parsed.type).toBe('error');
    client.close();
  });

  it('broadcasts messages to all connected clients', async () => {
    server = new NotebookWebSocketServer({ port: TEST_PORT, onMessage: mock(() => null) });
    server.start();

    const client1 = await connectClient();
    const client2 = await connectClient();
    await Bun.sleep(50);

    const msg1Promise = waitForMessage(client1);
    const msg2Promise = waitForMessage(client2);

    server.broadcast({ type: 'instance_status', seq: 1, timestamp: Date.now(), payload: { state: 'ready' } });

    const [msg1, msg2] = await Promise.all([msg1Promise, msg2Promise]);
    expect(JSON.parse(msg1).type).toBe('instance_status');
    expect(JSON.parse(msg2).type).toBe('instance_status');

    client1.close();
    client2.close();
  });

  it('sends message to specific client', async () => {
    server = new NotebookWebSocketServer({ port: TEST_PORT, onMessage: mock(() => null) });
    server.start();

    const client = await connectClient();
    await Bun.sleep(50);

    const msgPromise = waitForMessage(client);
    const clientId = server.getClientIds()[0]!;
    server.sendTo(clientId, { type: 'test', timestamp: Date.now(), payload: {} });

    const msg = await msgPromise;
    expect(JSON.parse(msg).type).toBe('test');
    client.close();
  });

  it('handles client disconnect gracefully', async () => {
    server = new NotebookWebSocketServer({ port: TEST_PORT, onMessage: mock(() => null) });
    server.start();

    const client = await connectClient();
    await Bun.sleep(50);
    expect(server.getClientIds()).toHaveLength(1);

    client.close();
    await Bun.sleep(100);
    expect(server.getClientIds()).toHaveLength(0);
  });

  it('tracks client count', async () => {
    server = new NotebookWebSocketServer({ port: TEST_PORT, onMessage: mock(() => null) });
    server.start();

    expect(server.clientCount).toBe(0);

    const c1 = await connectClient();
    await Bun.sleep(50);
    expect(server.clientCount).toBe(1);

    const c2 = await connectClient();
    await Bun.sleep(50);
    expect(server.clientCount).toBe(2);

    c1.close();
    await Bun.sleep(100);
    expect(server.clientCount).toBe(1);

    c2.close();
  });
});
