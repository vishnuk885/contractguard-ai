import crypto from 'crypto';
import { AnalysisStreamEvent, AnalysisStreamEventType } from '../../../../shared/types.ts';

interface StreamChannel {
  analysisId: string;
  workflowId: string;
  sequence: number;
  buffer: AnalysisStreamEvent[];
  subscribers: Set<(event: AnalysisStreamEvent) => void>;
  closed: boolean;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

const MAX_BUFFERED_EVENTS = 250;
const CHANNEL_TTL_MS = 5 * 60 * 1000;

export class AnalysisStreamBus {
  private static channels = new Map<string, StreamChannel>();

  static createChannel(analysisId: string, workflowId: string): void {
    const existing = this.channels.get(analysisId);
    if (existing?.cleanupTimer) {
      clearTimeout(existing.cleanupTimer);
    }
    this.channels.set(analysisId, {
      analysisId,
      workflowId,
      sequence: 0,
      buffer: [],
      subscribers: existing?.subscribers ?? new Set(),
      closed: false,
    });
  }

  static emit(
    analysisId: string,
    workflowId: string,
    type: AnalysisStreamEventType,
    payload: Omit<AnalysisStreamEvent, 'eventId' | 'sequence' | 'type' | 'analysisId' | 'workflowId' | 'timestamp'> = {}
  ): AnalysisStreamEvent {
    let channel = this.channels.get(analysisId);
    if (!channel) {
      this.createChannel(analysisId, workflowId);
      channel = this.channels.get(analysisId)!;
    }

    channel.sequence += 1;
    const event: AnalysisStreamEvent = {
      eventId: crypto.randomUUID(),
      sequence: channel.sequence,
      type,
      analysisId,
      workflowId,
      timestamp: new Date().toISOString(),
      ...payload,
    };

    channel.buffer.push(event);
    if (channel.buffer.length > MAX_BUFFERED_EVENTS) {
      channel.buffer.shift();
    }

    for (const sub of channel.subscribers) {
      try {
        sub(event);
      } catch {
        // Isolate subscriber callback errors from orchestration pipeline
      }
    }

    return event;
  }

  static subscribe(
    analysisId: string,
    listener: (event: AnalysisStreamEvent) => void,
    options: { replay?: boolean } = {}
  ): { unsubscribe: () => void; hasChannel: boolean; isClosed: boolean } {
    const channel = this.channels.get(analysisId);
    if (!channel) {
      return { unsubscribe: () => {}, hasChannel: false, isClosed: false };
    }

    if (options.replay !== false) {
      for (const buffered of channel.buffer) {
        try {
          listener(buffered);
        } catch {
          // Ignore subscriber errors during replay
        }
      }
    }

    if (channel.closed) {
      return { unsubscribe: () => {}, hasChannel: true, isClosed: true };
    }

    channel.subscribers.add(listener);
    return {
      hasChannel: true,
      isClosed: false,
      unsubscribe: () => {
        channel.subscribers.delete(listener);
      },
    };
  }

  static close(analysisId: string): void {
    const channel = this.channels.get(analysisId);
    if (!channel) return;
    channel.closed = true;
    channel.subscribers.clear();
    if (channel.cleanupTimer) {
      clearTimeout(channel.cleanupTimer);
    }
    channel.cleanupTimer = setTimeout(() => {
      this.channels.delete(analysisId);
    }, CHANNEL_TTL_MS);
    channel.cleanupTimer.unref?.();
  }
}
