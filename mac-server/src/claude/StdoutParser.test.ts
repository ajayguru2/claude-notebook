import { describe, it, expect, mock, beforeEach } from 'bun:test';
import { StdoutParser, type ClaudeEvent } from './StdoutParser.js';

describe('StdoutParser', () => {
  let parser: StdoutParser;
  let events: ClaudeEvent[];

  beforeEach(() => {
    events = [];
    parser = new StdoutParser((event) => {
      events.push(event);
    });
  });

  it('parses a single complete JSON line', () => {
    parser.feed('{"type":"system","subtype":"init","session_id":"abc"}\n');
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('system');
  });

  it('handles data split across multiple chunks', () => {
    parser.feed('{"type":"sys');
    expect(events).toHaveLength(0);
    parser.feed('tem","subtype":"init","session_id":"abc"}\n');
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('system');
  });

  it('handles multiple JSON lines in a single chunk', () => {
    parser.feed(
      '{"type":"system","subtype":"init","session_id":"a"}\n' +
      '{"type":"assistant","message":{"role":"assistant","content":"hi"}}\n'
    );
    expect(events).toHaveLength(2);
    expect(events[0]!.type).toBe('system');
    expect(events[1]!.type).toBe('assistant');
  });

  it('parses stream_event with content_block_delta', () => {
    const event = {
      type: 'stream_event',
      event: {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'Hello' },
      },
    };
    parser.feed(JSON.stringify(event) + '\n');
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('stream_event');
  });

  it('parses result event with cost data', () => {
    const event = {
      type: 'result',
      subtype: 'success',
      cost_usd: 0.003,
      duration_ms: 2500,
      duration_api_ms: 2100,
      is_error: false,
      num_turns: 1,
      session_id: 'sess-123',
      usage: {
        input_tokens: 500,
        output_tokens: 200,
      },
    };
    parser.feed(JSON.stringify(event) + '\n');
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('result');
  });

  it('ignores empty lines', () => {
    parser.feed('\n\n{"type":"system","subtype":"init","session_id":"a"}\n\n');
    expect(events).toHaveLength(1);
  });

  it('calls error handler on invalid JSON', () => {
    const errors: Error[] = [];
    parser = new StdoutParser(
      (event) => events.push(event),
      (err) => errors.push(err)
    );

    parser.feed('this is not json\n');
    expect(events).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('Failed to parse');
  });

  it('continues parsing after invalid JSON line', () => {
    const errors: Error[] = [];
    parser = new StdoutParser(
      (event) => events.push(event),
      (err) => errors.push(err)
    );

    parser.feed('bad json\n{"type":"system","subtype":"init","session_id":"a"}\n');
    expect(errors).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it('handles carriage return + newline (Windows-style)', () => {
    parser.feed('{"type":"system","subtype":"init","session_id":"a"}\r\n');
    expect(events).toHaveLength(1);
  });

  it('handles data with no trailing newline (buffer holds it)', () => {
    parser.feed('{"type":"system","subtype":"init","session_id":"a"}');
    expect(events).toHaveLength(0);
    // Flush remaining buffer
    parser.flush();
    expect(events).toHaveLength(1);
  });

  it('does not emit duplicates on flush when buffer is empty', () => {
    parser.feed('{"type":"system","subtype":"init","session_id":"a"}\n');
    expect(events).toHaveLength(1);
    parser.flush();
    expect(events).toHaveLength(1);
  });
});
