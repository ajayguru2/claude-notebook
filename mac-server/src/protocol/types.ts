import { z } from 'zod/v4';

// ─── Message Envelope ────────────────────────────────────────────────

export const MessageEnvelopeSchema = z.object({
  type: z.string(),
  requestId: z.string().uuid().optional(),
  seq: z.number().int().nonnegative().optional(),
  timestamp: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown()),
});

export type MessageEnvelope = z.infer<typeof MessageEnvelopeSchema>;

// ─── iPad → Mac Messages ────────────────────────────────────────────

export const LaunchInstancePayloadSchema = z.object({
  cwd: z.string().min(1),
  scopedDirs: z.array(z.string()).optional(),
  model: z.string().optional(),
  systemPrompt: z.string().optional(),
  maxBudgetUsd: z.number().positive().optional(),
  permissionMode: z.enum(['default', 'plan', 'bypassPermissions']).optional(),
});

export type LaunchInstancePayload = z.infer<typeof LaunchInstancePayloadSchema>;

export const KillInstancePayloadSchema = z.object({
  instanceId: z.string().uuid(),
});

export type KillInstancePayload = z.infer<typeof KillInstancePayloadSchema>;

export const SendPromptPayloadSchema = z.object({
  instanceId: z.string().uuid(),
  turnId: z.string().uuid(),
  content: z.string().min(1),
});

export type SendPromptPayload = z.infer<typeof SendPromptPayloadSchema>;

export const ImageContentBlockSchema = z.object({
  type: z.literal('image'),
  source: z.object({
    type: z.literal('base64'),
    media_type: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
    data: z.string().min(1),
  }),
});

export const TextContentBlockSchema = z.object({
  type: z.literal('text'),
  text: z.string().min(1),
});

export const ContentBlockSchema = z.discriminatedUnion('type', [
  TextContentBlockSchema,
  ImageContentBlockSchema,
]);

export type ContentBlock = z.infer<typeof ContentBlockSchema>;

export const SendMultimodalPayloadSchema = z.object({
  instanceId: z.string().uuid(),
  turnId: z.string().uuid(),
  content: z.array(ContentBlockSchema).min(1),
});

export type SendMultimodalPayload = z.infer<typeof SendMultimodalPayloadSchema>;

export const BrowseDirectoryPayloadSchema = z.object({
  path: z.string().min(1),
});

export type BrowseDirectoryPayload = z.infer<typeof BrowseDirectoryPayloadSchema>;

// ─── Mac → iPad Messages ────────────────────────────────────────────

export const InstanceLaunchedPayloadSchema = z.object({
  instanceId: z.string().uuid(),
  sessionId: z.string().uuid(),
  cwd: z.string().min(1),
  state: z.enum(['starting', 'ready', 'busy', 'dead', 'error']),
  model: z.string().optional(),
});

export type InstanceLaunchedPayload = z.infer<typeof InstanceLaunchedPayloadSchema>;

export const InstanceKilledPayloadSchema = z.object({
  instanceId: z.string().uuid(),
  finalCostUsd: z.number().nonnegative(),
});

export type InstanceKilledPayload = z.infer<typeof InstanceKilledPayloadSchema>;

export const InstanceStatusPayloadSchema = z.object({
  instanceId: z.string().uuid(),
  state: z.enum(['starting', 'ready', 'busy', 'dead', 'error']),
  currentTurnId: z.string().uuid().nullable(),
  totalCostUsd: z.number().nonnegative(),
  errorMessage: z.string().optional(),
});

export type InstanceStatusPayload = z.infer<typeof InstanceStatusPayloadSchema>;

export const StreamDeltaPayloadSchema = z.object({
  instanceId: z.string().uuid(),
  turnId: z.string().uuid(),
  blockIndex: z.number().int().nonnegative(),
  blockType: z.enum(['text', 'tool_use']),
  delta: z.string(),
});

export type StreamDeltaPayload = z.infer<typeof StreamDeltaPayloadSchema>;

export const StreamToolUsePayloadSchema = z.object({
  instanceId: z.string().uuid(),
  turnId: z.string().uuid(),
  blockIndex: z.number().int().nonnegative(),
  toolName: z.string(),
  toolInput: z.record(z.string(), z.unknown()),
});

export type StreamToolUsePayload = z.infer<typeof StreamToolUsePayloadSchema>;

export const TurnCompletePayloadSchema = z.object({
  instanceId: z.string().uuid(),
  turnId: z.string().uuid(),
  costUsd: z.number().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  stopReason: z.string(),
});

export type TurnCompletePayload = z.infer<typeof TurnCompletePayloadSchema>;

export const ErrorPayloadSchema = z.object({
  instanceId: z.string().uuid().optional(),
  code: z.string(),
  message: z.string(),
});

export type ErrorPayload = z.infer<typeof ErrorPayloadSchema>;

// ─── Message Type Constants ─────────────────────────────────────────

export const MESSAGE_TYPES = {
  // iPad → Mac
  LAUNCH_INSTANCE: 'launch_instance',
  KILL_INSTANCE: 'kill_instance',
  SEND_PROMPT: 'send_prompt',
  SEND_MULTIMODAL: 'send_multimodal',
  BROWSE_DIRECTORY: 'browse_directory',

  // Mac → iPad
  INSTANCE_LAUNCHED: 'instance_launched',
  INSTANCE_KILLED: 'instance_killed',
  INSTANCE_STATUS: 'instance_status',
  STREAM_DELTA: 'stream_delta',
  STREAM_TOOL_USE: 'stream_tool_use',
  TURN_COMPLETE: 'turn_complete',
  DIRECTORY_LISTING: 'directory_listing',
  SUGGESTED_REPOS: 'suggested_repos',
  ERROR: 'error',
} as const;

export type MessageType = (typeof MESSAGE_TYPES)[keyof typeof MESSAGE_TYPES];

// ─── Inbound Message Validation ─────────────────────────────────────

const INBOUND_PAYLOAD_SCHEMAS = {
  [MESSAGE_TYPES.LAUNCH_INSTANCE]: LaunchInstancePayloadSchema,
  [MESSAGE_TYPES.KILL_INSTANCE]: KillInstancePayloadSchema,
  [MESSAGE_TYPES.SEND_PROMPT]: SendPromptPayloadSchema,
  [MESSAGE_TYPES.SEND_MULTIMODAL]: SendMultimodalPayloadSchema,
  [MESSAGE_TYPES.BROWSE_DIRECTORY]: BrowseDirectoryPayloadSchema,
} as const;

export type InboundMessageType = keyof typeof INBOUND_PAYLOAD_SCHEMAS;

/**
 * Validates a raw JSON message from the iPad.
 * @throws {ZodError} if validation fails
 * @returns The validated message envelope with typed payload
 */
export function validateInboundMessage(raw: unknown): {
  type: InboundMessageType;
  requestId: string | undefined;
  timestamp: number;
  payload: unknown;
} {
  const envelope = MessageEnvelopeSchema.parse(raw);
  const type = envelope.type as InboundMessageType;

  const payloadSchema = INBOUND_PAYLOAD_SCHEMAS[type];
  if (!payloadSchema) {
    throw new Error(`Unknown inbound message type: ${envelope.type}`);
  }

  const payload = payloadSchema.parse(envelope.payload);
  return {
    type,
    requestId: envelope.requestId,
    timestamp: envelope.timestamp,
    payload,
  };
}
