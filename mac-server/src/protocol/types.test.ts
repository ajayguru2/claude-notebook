import { describe, it, expect } from 'bun:test';
import {
  validateInboundMessage,
  LaunchInstancePayloadSchema,
  KillInstancePayloadSchema,
  SendPromptPayloadSchema,
  SendMultimodalPayloadSchema,
  MessageEnvelopeSchema,
  InstanceLaunchedPayloadSchema,
  InstanceStatusPayloadSchema,
  StreamDeltaPayloadSchema,
  TurnCompletePayloadSchema,
  ErrorPayloadSchema,
  MESSAGE_TYPES,
} from './types.js';

// ─── Helpers ──────────────────────────────────────────────────────────

function makeEnvelope(type: string, payload: Record<string, unknown>, requestId?: string) {
  return {
    type,
    requestId,
    timestamp: Date.now(),
    payload,
  };
}

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

// ─── MessageEnvelope ──────────────────────────────────────────────────

describe('MessageEnvelopeSchema', () => {
  it('accepts a valid envelope with all fields', () => {
    const result = MessageEnvelopeSchema.parse({
      type: 'launch_instance',
      requestId: VALID_UUID,
      seq: 0,
      timestamp: Date.now(),
      payload: { cwd: '/tmp' },
    });
    expect(result.type).toBe('launch_instance');
  });

  it('accepts envelope without optional fields', () => {
    const result = MessageEnvelopeSchema.parse({
      type: 'test',
      timestamp: Date.now(),
      payload: {},
    });
    expect(result.requestId).toBeUndefined();
    expect(result.seq).toBeUndefined();
  });

  it('rejects envelope without type', () => {
    expect(() =>
      MessageEnvelopeSchema.parse({ timestamp: Date.now(), payload: {} })
    ).toThrow();
  });

  it('rejects envelope without timestamp', () => {
    expect(() =>
      MessageEnvelopeSchema.parse({ type: 'test', payload: {} })
    ).toThrow();
  });

  it('rejects envelope without payload', () => {
    expect(() =>
      MessageEnvelopeSchema.parse({ type: 'test', timestamp: Date.now() })
    ).toThrow();
  });

  it('rejects invalid requestId (not UUID)', () => {
    expect(() =>
      MessageEnvelopeSchema.parse({
        type: 'test',
        requestId: 'not-a-uuid',
        timestamp: Date.now(),
        payload: {},
      })
    ).toThrow();
  });

  it('rejects negative seq', () => {
    expect(() =>
      MessageEnvelopeSchema.parse({
        type: 'test',
        seq: -1,
        timestamp: Date.now(),
        payload: {},
      })
    ).toThrow();
  });

  it('rejects zero timestamp', () => {
    expect(() =>
      MessageEnvelopeSchema.parse({ type: 'test', timestamp: 0, payload: {} })
    ).toThrow();
  });
});

// ─── LaunchInstancePayload ────────────────────────────────────────────

describe('LaunchInstancePayloadSchema', () => {
  it('accepts valid minimal payload', () => {
    const result = LaunchInstancePayloadSchema.parse({ cwd: '/Users/dev/project' });
    expect(result.cwd).toBe('/Users/dev/project');
    expect(result.scopedDirs).toBeUndefined();
  });

  it('accepts payload with all optional fields', () => {
    const result = LaunchInstancePayloadSchema.parse({
      cwd: '/Users/dev/project',
      scopedDirs: ['src/auth', 'src/models'],
      model: 'sonnet',
      systemPrompt: 'You are working on auth.',
      maxBudgetUsd: 5.0,
      permissionMode: 'default',
    });
    expect(result.scopedDirs).toHaveLength(2);
    expect(result.maxBudgetUsd).toBe(5.0);
  });

  it('rejects empty cwd', () => {
    expect(() => LaunchInstancePayloadSchema.parse({ cwd: '' })).toThrow();
  });

  it('rejects missing cwd', () => {
    expect(() => LaunchInstancePayloadSchema.parse({})).toThrow();
  });

  it('rejects negative maxBudgetUsd', () => {
    expect(() =>
      LaunchInstancePayloadSchema.parse({ cwd: '/tmp', maxBudgetUsd: -1 })
    ).toThrow();
  });

  it('rejects zero maxBudgetUsd', () => {
    expect(() =>
      LaunchInstancePayloadSchema.parse({ cwd: '/tmp', maxBudgetUsd: 0 })
    ).toThrow();
  });

  it('rejects invalid permissionMode', () => {
    expect(() =>
      LaunchInstancePayloadSchema.parse({ cwd: '/tmp', permissionMode: 'yolo' })
    ).toThrow();
  });
});

// ─── KillInstancePayload ──────────────────────────────────────────────

describe('KillInstancePayloadSchema', () => {
  it('accepts valid UUID', () => {
    const result = KillInstancePayloadSchema.parse({ instanceId: VALID_UUID });
    expect(result.instanceId).toBe(VALID_UUID);
  });

  it('rejects non-UUID instanceId', () => {
    expect(() =>
      KillInstancePayloadSchema.parse({ instanceId: 'abc123' })
    ).toThrow();
  });

  it('rejects missing instanceId', () => {
    expect(() => KillInstancePayloadSchema.parse({})).toThrow();
  });
});

// ─── SendPromptPayload ────────────────────────────────────────────────

describe('SendPromptPayloadSchema', () => {
  it('accepts valid prompt', () => {
    const result = SendPromptPayloadSchema.parse({
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      content: 'Fix the hover bug',
    });
    expect(result.content).toBe('Fix the hover bug');
  });

  it('rejects empty content', () => {
    expect(() =>
      SendPromptPayloadSchema.parse({
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        content: '',
      })
    ).toThrow();
  });

  it('rejects non-UUID instanceId', () => {
    expect(() =>
      SendPromptPayloadSchema.parse({
        instanceId: 'bad',
        turnId: VALID_UUID,
        content: 'hello',
      })
    ).toThrow();
  });
});

// ─── SendMultimodalPayload ────────────────────────────────────────────

describe('SendMultimodalPayloadSchema', () => {
  it('accepts text-only content array', () => {
    const result = SendMultimodalPayloadSchema.parse({
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      content: [{ type: 'text', text: 'Implement this' }],
    });
    expect(result.content).toHaveLength(1);
  });

  it('accepts text + image content array', () => {
    const result = SendMultimodalPayloadSchema.parse({
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      content: [
        { type: 'text', text: 'Implement the architecture in this diagram:' },
        {
          type: 'image',
          source: {
            type: 'base64',
            media_type: 'image/png',
            data: 'iVBORw0KGgoAAAANS...',
          },
        },
      ],
    });
    expect(result.content).toHaveLength(2);
  });

  it('rejects empty content array', () => {
    expect(() =>
      SendMultimodalPayloadSchema.parse({
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        content: [],
      })
    ).toThrow();
  });

  it('rejects unknown content block type', () => {
    expect(() =>
      SendMultimodalPayloadSchema.parse({
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        content: [{ type: 'video', url: 'https://example.com' }],
      })
    ).toThrow();
  });

  it('rejects image with unsupported media type', () => {
    expect(() =>
      SendMultimodalPayloadSchema.parse({
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/bmp', data: 'abc' },
          },
        ],
      })
    ).toThrow();
  });

  it('rejects image with empty data', () => {
    expect(() =>
      SendMultimodalPayloadSchema.parse({
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: '' },
          },
        ],
      })
    ).toThrow();
  });
});

// ─── Outbound Message Schemas ─────────────────────────────────────────

describe('InstanceLaunchedPayloadSchema', () => {
  it('accepts a launched instance with cwd', () => {
    const result = InstanceLaunchedPayloadSchema.parse({
      instanceId: VALID_UUID,
      sessionId: VALID_UUID,
      cwd: '/Users/dev/project',
      state: 'ready',
    });
    expect(result.cwd).toBe('/Users/dev/project');
  });
});

describe('InstanceStatusPayloadSchema', () => {
  it('accepts valid status with null turnId', () => {
    const result = InstanceStatusPayloadSchema.parse({
      instanceId: VALID_UUID,
      state: 'ready',
      currentTurnId: null,
      totalCostUsd: 0,
    });
    expect(result.state).toBe('ready');
    expect(result.currentTurnId).toBeNull();
  });

  it('accepts all valid states', () => {
    for (const state of ['starting', 'ready', 'busy', 'dead', 'error'] as const) {
      const result = InstanceStatusPayloadSchema.parse({
        instanceId: VALID_UUID,
        state,
        currentTurnId: null,
        totalCostUsd: 0,
      });
      expect(result.state).toBe(state);
    }
  });

  it('rejects invalid state', () => {
    expect(() =>
      InstanceStatusPayloadSchema.parse({
        instanceId: VALID_UUID,
        state: 'unknown',
        currentTurnId: null,
        totalCostUsd: 0,
      })
    ).toThrow();
  });
});

describe('StreamDeltaPayloadSchema', () => {
  it('accepts valid text delta', () => {
    const result = StreamDeltaPayloadSchema.parse({
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      blockIndex: 0,
      blockType: 'text',
      delta: 'Here is my ',
    });
    expect(result.delta).toBe('Here is my ');
  });

  it('accepts tool_use block type', () => {
    const result = StreamDeltaPayloadSchema.parse({
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      blockIndex: 1,
      blockType: 'tool_use',
      delta: '{"file_path":',
    });
    expect(result.blockType).toBe('tool_use');
  });
});

describe('TurnCompletePayloadSchema', () => {
  it('accepts valid turn completion', () => {
    const result = TurnCompletePayloadSchema.parse({
      instanceId: VALID_UUID,
      turnId: VALID_UUID,
      costUsd: 0.0034,
      durationMs: 4500,
      inputTokens: 1200,
      outputTokens: 450,
      stopReason: 'end_turn',
    });
    expect(result.costUsd).toBe(0.0034);
    expect(result.stopReason).toBe('end_turn');
  });

  it('rejects negative cost', () => {
    expect(() =>
      TurnCompletePayloadSchema.parse({
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        costUsd: -1,
        durationMs: 100,
        inputTokens: 100,
        outputTokens: 50,
        stopReason: 'end_turn',
      })
    ).toThrow();
  });
});

describe('ErrorPayloadSchema', () => {
  it('accepts error with instanceId', () => {
    const result = ErrorPayloadSchema.parse({
      instanceId: VALID_UUID,
      code: 'INSTANCE_NOT_FOUND',
      message: 'No instance with that ID',
    });
    expect(result.code).toBe('INSTANCE_NOT_FOUND');
  });

  it('accepts error without instanceId (server-level error)', () => {
    const result = ErrorPayloadSchema.parse({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong',
    });
    expect(result.instanceId).toBeUndefined();
  });
});

// ─── validateInboundMessage ───────────────────────────────────────────

describe('validateInboundMessage', () => {
  it('validates a launch_instance message', () => {
    const msg = makeEnvelope(
      MESSAGE_TYPES.LAUNCH_INSTANCE,
      { cwd: '/Users/dev/project' },
      VALID_UUID
    );
    const result = validateInboundMessage(msg);
    expect(result.type).toBe('launch_instance');
    expect(result.requestId).toBe(VALID_UUID);
  });

  it('validates a kill_instance message', () => {
    const msg = makeEnvelope(
      MESSAGE_TYPES.KILL_INSTANCE,
      { instanceId: VALID_UUID },
      VALID_UUID
    );
    const result = validateInboundMessage(msg);
    expect(result.type).toBe('kill_instance');
  });

  it('validates a send_prompt message', () => {
    const msg = makeEnvelope(
      MESSAGE_TYPES.SEND_PROMPT,
      { instanceId: VALID_UUID, turnId: VALID_UUID, content: 'hello' },
      VALID_UUID
    );
    const result = validateInboundMessage(msg);
    expect(result.type).toBe('send_prompt');
  });

  it('validates a send_multimodal message', () => {
    const msg = makeEnvelope(
      MESSAGE_TYPES.SEND_MULTIMODAL,
      {
        instanceId: VALID_UUID,
        turnId: VALID_UUID,
        content: [{ type: 'text', text: 'do it' }],
      },
      VALID_UUID
    );
    const result = validateInboundMessage(msg);
    expect(result.type).toBe('send_multimodal');
  });

  it('throws on unknown message type', () => {
    const msg = makeEnvelope('unknown_type', {}, VALID_UUID);
    expect(() => validateInboundMessage(msg)).toThrow('Unknown inbound message type');
  });

  it('throws on malformed envelope (missing timestamp)', () => {
    expect(() =>
      validateInboundMessage({ type: 'launch_instance', payload: { cwd: '/tmp' } })
    ).toThrow();
  });

  it('throws on valid envelope but invalid payload', () => {
    const msg = makeEnvelope(MESSAGE_TYPES.LAUNCH_INSTANCE, { cwd: '' }, VALID_UUID);
    expect(() => validateInboundMessage(msg)).toThrow();
  });

  it('throws on null input', () => {
    expect(() => validateInboundMessage(null)).toThrow();
  });

  it('throws on string input', () => {
    expect(() => validateInboundMessage('not an object')).toThrow();
  });
});
