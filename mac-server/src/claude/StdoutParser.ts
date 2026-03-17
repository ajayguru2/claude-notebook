/**
 * Parses newline-delimited JSON (NDJSON) from Claude Code's stdout.
 * Each line is a JSON object representing a Claude Code event.
 */

export interface ClaudeEvent {
  type: string;
  subtype?: string;
  [key: string]: unknown;
}

type EventCallback = (event: ClaudeEvent) => void;
type ErrorCallback = (error: Error) => void;

export class StdoutParser {
  private buffer = '';
  private readonly onEvent: EventCallback;
  private readonly onError: ErrorCallback;

  constructor(onEvent: EventCallback, onError?: ErrorCallback) {
    this.onEvent = onEvent;
    this.onError = onError ?? (() => {});
  }

  /**
   * Feed raw stdout data into the parser.
   * May contain partial lines, multiple lines, or both.
   */
  feed(data: string): void {
    this.buffer += data;
    this.processBuffer();
  }

  /**
   * Process any remaining data in the buffer.
   * Call this when the process exits to handle unterminated lines.
   */
  flush(): void {
    if (this.buffer.length > 0) {
      this.parseLine(this.buffer);
      this.buffer = '';
    }
  }

  private processBuffer(): void {
    let newlineIndex: number;

    while ((newlineIndex = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      this.parseLine(line);
    }
  }

  private parseLine(raw: string): void {
    const trimmed = raw.replace(/\r$/, '').trim();
    if (trimmed.length === 0) {
      return;
    }

    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed !== 'object' || parsed === null) {
        this.onError(new Error(`Failed to parse stdout line: expected object, got ${typeof parsed}`));
        return;
      }
      this.onEvent(parsed as ClaudeEvent);
    } catch (err) {
      this.onError(
        new Error(`Failed to parse stdout line: ${err instanceof Error ? err.message : String(err)}`)
      );
    }
  }
}
