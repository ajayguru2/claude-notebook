import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { MessageRouter, type MessageHandler } from './MessageRouter.js';
import { MESSAGE_TYPES } from '../protocol/types.js';

describe('MessageRouter', () => {
  let router: MessageRouter;
  let handlers: Record<string, ReturnType<typeof mock>>;

  const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

  function makeMessage(type: string, payload: Record<string, unknown>, requestId?: string) {
    return JSON.stringify({
      type,
      requestId: requestId ?? VALID_UUID,
      timestamp: Date.now(),
      payload,
    });
  }

  beforeEach(() => {
    handlers = {
      [MESSAGE_TYPES.LAUNCH_INSTANCE]: mock(),
      [MESSAGE_TYPES.KILL_INSTANCE]: mock(),
      [MESSAGE_TYPES.SEND_PROMPT]: mock(),
      [MESSAGE_TYPES.SEND_MULTIMODAL]: mock(),
    };

    router = new MessageRouter(handlers as Record<string, MessageHandler>);
  });

  it('routes launch_instance to the correct handler', () => {
    const msg = makeMessage(MESSAGE_TYPES.LAUNCH_INSTANCE, { cwd: '/tmp/project' });
    router.route(msg);

    expect(handlers[MESSAGE_TYPES.LAUNCH_INSTANCE]).toHaveBeenCalledTimes(1);
    const [validated] = handlers[MESSAGE_TYPES.LAUNCH_INSTANCE]!.mock.calls[0]!;
    expect(validated.type).toBe(MESSAGE_TYPES.LAUNCH_INSTANCE);
    expect(validated.payload.cwd).toBe('/tmp/project');
  });

  it('routes kill_instance to the correct handler', () => {
    const msg = makeMessage(MESSAGE_TYPES.KILL_INSTANCE, { instanceId: VALID_UUID });
    router.route(msg);

    expect(handlers[MESSAGE_TYPES.KILL_INSTANCE]).toHaveBeenCalledTimes(1);
  });

  it('routes send_prompt to the correct handler', () => {
    const msg = makeMessage(MESSAGE_TYPES.SEND_PROMPT, {
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      content: 'hello',
    });
    router.route(msg);

    expect(handlers[MESSAGE_TYPES.SEND_PROMPT]).toHaveBeenCalledTimes(1);
  });

  it('returns error for invalid JSON', () => {
    const result = router.route('not json');
    expect(result).toBeDefined();
    expect(result!.type).toBe('error');
    expect(result!.payload.code).toBe('INVALID_JSON');
  });

  it('returns error for unknown message type', () => {
    const msg = makeMessage('totally_unknown', {});
    const result = router.route(msg);
    expect(result).toBeDefined();
    expect(result!.type).toBe('error');
    expect(result!.payload.code).toBe('UNKNOWN_MESSAGE_TYPE');
  });

  it('returns error for valid type but invalid payload', () => {
    const msg = makeMessage(MESSAGE_TYPES.LAUNCH_INSTANCE, { cwd: '' }); // empty cwd
    const result = router.route(msg);
    expect(result).toBeDefined();
    expect(result!.type).toBe('error');
    expect(result!.payload.code).toBe('VALIDATION_ERROR');
  });

  it('returns null on successful routing', () => {
    const msg = makeMessage(MESSAGE_TYPES.LAUNCH_INSTANCE, { cwd: '/tmp' });
    const result = router.route(msg);
    expect(result).toBeNull();
  });

  it('returns error when handler throws', () => {
    handlers[MESSAGE_TYPES.LAUNCH_INSTANCE]!.mockImplementation(() => {
      throw new Error('Instance limit reached');
    });

    const msg = makeMessage(MESSAGE_TYPES.LAUNCH_INSTANCE, { cwd: '/tmp' });
    const result = router.route(msg);
    expect(result).toBeDefined();
    expect(result!.type).toBe('error');
    expect(result!.payload.code).toBe('HANDLER_ERROR');
    expect(result!.payload.message).toContain('Instance limit reached');
  });

  it('passes requestId through to handler', () => {
    const reqId = '660e8400-e29b-41d4-a716-446655440000';
    const msg = makeMessage(MESSAGE_TYPES.LAUNCH_INSTANCE, { cwd: '/tmp' }, reqId);
    router.route(msg);

    const [validated] = handlers[MESSAGE_TYPES.LAUNCH_INSTANCE]!.mock.calls[0]!;
    expect(validated.requestId).toBe(reqId);
  });
});
