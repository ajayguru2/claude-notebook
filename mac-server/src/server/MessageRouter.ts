import { validateInboundMessage, type InboundMessageType } from '../protocol/types.js';

// ─── Types ────────────────────────────────────────────────────────────

export interface ValidatedMessage {
  type: InboundMessageType;
  requestId: string | undefined;
  timestamp: number;
  payload: unknown;
}

export type MessageHandler = (message: ValidatedMessage) => void;

export interface ErrorResponse {
  type: 'error';
  requestId?: string | undefined;
  timestamp: number;
  payload: {
    code: string;
    message: string;
  };
}

/**
 * Routes incoming WebSocket messages to registered handlers.
 * Validates message format and payload before routing.
 * Returns an error response if validation or handling fails, null on success.
 */
export class MessageRouter {
  private readonly handlers: Record<string, MessageHandler>;

  constructor(handlers: Record<string, MessageHandler>) {
    this.handlers = handlers;
  }

  /**
   * Parse, validate, and route a raw JSON message string.
   * @returns ErrorResponse if something went wrong, null on success
   */
  route(rawMessage: string): ErrorResponse | null {
    // Step 1: Parse JSON
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessage);
    } catch {
      return this.makeError('INVALID_JSON', 'Message is not valid JSON');
    }

    // Step 2: Validate envelope + payload
    let validated: ValidatedMessage;
    try {
      validated = validateInboundMessage(parsed);
    } catch (err) {
      // Distinguish between unknown type and validation error
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('Unknown inbound message type')) {
        return this.makeError('UNKNOWN_MESSAGE_TYPE', message);
      }
      return this.makeError('VALIDATION_ERROR', message);
    }

    // Step 3: Dispatch to handler
    const handler = this.handlers[validated.type];
    if (!handler) {
      return this.makeError('NO_HANDLER', `No handler registered for message type: ${validated.type}`);
    }

    try {
      handler(validated);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.makeError('HANDLER_ERROR', message, validated.requestId);
    }

    return null;
  }

  private makeError(code: string, message: string, requestId?: string): ErrorResponse {
    return {
      type: 'error',
      requestId,
      timestamp: Date.now(),
      payload: { code, message },
    };
  }
}
