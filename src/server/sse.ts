import type { Event } from "../shared/types";

export interface SSEMsg extends Event {
  project: string;
}

const encoder = new TextEncoder();

/**
 * Manages active Server-Sent Events subscribers and broadcasts committed
 * board or project-list events.
 */
export class SSEHub {
  private readonly subs = new Set<ReadableStreamDefaultController<Uint8Array>>();

  get subscriberCount(): number {
    return this.subs.size;
  }

  publish(project: string, event: Event): void {
    if (this.subs.size === 0) return;
    const msg: SSEMsg = { project, ...event };
    const chunk = encoder.encode(`data: ${JSON.stringify(msg)}\n\n`);
    for (const ctrl of [...this.subs]) {
      try {
        ctrl.enqueue(chunk);
      } catch {
        this.subs.delete(ctrl);
      }
    }
  }

  createStream(signal?: AbortSignal): ReadableStream<Uint8Array> {
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (controllerRef) {
        this.subs.delete(controllerRef);
        controllerRef = null;
      }
    };

    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        controllerRef = controller;
        this.subs.add(controller);
        controller.enqueue(encoder.encode("retry: 2000\n\n"));

        pingTimer = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {
            cleanup();
          }
        }, 25_000);

        if (signal) {
          if (signal.aborted) {
            cleanup();
            try {
              controller.close();
            } catch {
              // ignore close errors
            }
          } else {
            signal.addEventListener(
              "abort",
              () => {
                cleanup();
                try {
                  controller.close();
                } catch {
                  // ignore close errors
                }
              },
              { once: true }
            );
          }
        }
      },
      cancel: () => {
        cleanup();
      },
    });
  }
}
