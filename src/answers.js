import { api } from "./apiClient";
import { showConnecting, tappedButton, waitToRetry } from "./connecting";

const TIMEOUTS = [6000, 10_000, 15_000, 30_000];

/**
 * Sends a game or quiz step until the server replies. The server recognises a step that is sent
 * again and repeats its first result. `note` shows "Connecting..." at the tapped button.
 */
export async function sendStep(path, body, { signal, note = false, onFailed } = {}) {
  let hide = null;
  try {
    for (let count = 0; ; count += 1) {
      const sent = Date.now();
      const arrived = (data) => ({ ...data, received_at: Date.now(), round_trip: Date.now() - sent });
      try {
        return arrived(await api(path, { method: "POST", body, signal, retry: false, timeout: TIMEOUTS[Math.min(count, TIMEOUTS.length - 1)] }));
      } catch (error) {
        if (signal?.aborted) throw error;
        if (error.data?.timed_out) return arrived(error.data);
        const again = error.connection || error.status === 429 || error.status >= 500;
        if (!again) throw error;
        if (note) hide ||= showConnecting(tappedButton());
        onFailed?.(count);
        await waitToRetry(count, signal);
      }
    }
  } finally {
    hide?.();
  }
}
