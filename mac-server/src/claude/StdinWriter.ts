import type { Writable } from 'node:stream';

/**
 * Content block for multimodal messages.
 */
export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ImageBlock {
  type: 'image';
  source: {
    type: 'base64';
    media_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    data: string;
  };
}

export type ContentBlock = TextBlock | ImageBlock;

/**
 * Writes structured JSON messages to Claude Code's stdin.
 * Each message is a single JSON line (NDJSON format).
 */
export class StdinWriter {
  private readonly stream: Writable;

  constructor(stream: Writable) {
    this.stream = stream;
  }

  /**
   * Send a text-only user message.
   * @throws {Error} if the stream is not writable
   */
  sendTextMessage(content: string): void {
    this.writeMessage({
      type: 'user',
      message: {
        role: 'user',
        content,
      },
    });
  }

  /**
   * Send a multimodal user message (text + images).
   * @throws {Error} if the stream is not writable
   */
  sendMultimodalMessage(content: ContentBlock[]): void {
    this.writeMessage({
      type: 'user',
      message: {
        role: 'user',
        content,
      },
    });
  }

  private writeMessage(msg: unknown): void {
    if (this.stream.destroyed || this.stream.writableEnded) {
      throw new Error('Cannot write to closed or destroyed stream');
    }

    const json = JSON.stringify(msg) + '\n';
    this.stream.write(json, 'utf-8');
  }
}
