import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { Writable } from 'node:stream';
import { StdinWriter } from './StdinWriter.js';

function createMockWritable(): { writable: Writable; chunks: string[] } {
  const chunks: string[] = [];
  const writable = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString('utf-8'));
      callback();
    },
  });
  return { writable, chunks };
}

describe('StdinWriter', () => {
  let writer: StdinWriter;
  let chunks: string[];
  let writable: Writable;

  beforeEach(() => {
    const mock = createMockWritable();
    writable = mock.writable;
    chunks = mock.chunks;
    writer = new StdinWriter(writable);
  });

  it('writes a text-only user message as a single JSON line', () => {
    writer.sendTextMessage('Hello Claude');
    expect(chunks).toHaveLength(1);
    const parsed = JSON.parse(chunks[0]!);
    expect(parsed.type).toBe('user');
    expect(parsed.message.role).toBe('user');
    expect(parsed.message.content).toBe('Hello Claude');
  });

  it('appends a newline after each message', () => {
    writer.sendTextMessage('test');
    expect(chunks[0]!.endsWith('\n')).toBe(true);
  });

  it('writes a multimodal message with text and image', () => {
    writer.sendMultimodalMessage([
      { type: 'text', text: 'Look at this diagram:' },
      {
        type: 'image',
        source: {
          type: 'base64' as const,
          media_type: 'image/png' as const,
          data: 'iVBORw0KGgo=',
        },
      },
    ]);

    expect(chunks).toHaveLength(1);
    const parsed = JSON.parse(chunks[0]!);
    expect(parsed.type).toBe('user');
    expect(parsed.message.role).toBe('user');
    expect(parsed.message.content).toHaveLength(2);
    expect(parsed.message.content[0].type).toBe('text');
    expect(parsed.message.content[1].type).toBe('image');
  });

  it('writes valid JSON that can be parsed', () => {
    writer.sendTextMessage('Hello "world" with special chars: \n\t\\');
    const parsed = JSON.parse(chunks[0]!);
    expect(parsed.message.content).toBe('Hello "world" with special chars: \n\t\\');
  });

  it('handles multiple sequential writes', () => {
    writer.sendTextMessage('first');
    writer.sendTextMessage('second');
    writer.sendTextMessage('third');
    expect(chunks).toHaveLength(3);

    for (const chunk of chunks) {
      const parsed = JSON.parse(chunk);
      expect(parsed.type).toBe('user');
    }
  });

  it('throws when writing to a closed stream', () => {
    writable.destroy();
    expect(() => writer.sendTextMessage('test')).toThrow();
  });

  it('throws when writing to an ended stream', () => {
    writable.end();
    expect(() => writer.sendTextMessage('test')).toThrow();
  });
});
