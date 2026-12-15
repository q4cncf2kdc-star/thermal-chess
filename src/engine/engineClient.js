import ChessWorker from './chessWorker.js?worker';

/**
 * Clean async client wrapper around the dedicated chess Web Worker.
 * Uses Vite's native `?worker` bundling so GitHub Pages relative paths work seamlessly.
 * Keeps 60fps 3D rendering completely unblocked on the main thread.
 */
export class EngineClient {
  constructor() {
    this.worker = null;
    this.nextId = 1;
    this.pending = new Map();
    this._spawn();
  }

  _spawn() {
    this.worker = new ChessWorker();

    this.worker.onmessage = (event) => {
      const { id, type, result, evalCp, error } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);

      if (type === 'error') {
        entry.reject(new Error(error));
      } else if (type === 'searchResult') {
        entry.resolve(result);
      } else if (type === 'evalResult') {
        entry.resolve(evalCp);
      }
    };

    const failAll = (msg) => {
      for (const [, entry] of this.pending) {
        entry.reject(new Error(msg));
      }
      this.pending.clear();
    };

    this.worker.onerror = (err) => {
      failAll(err?.message || 'Chess worker error');
    };

    this.worker.onmessageerror = () => {
      failAll('Chess worker message serialization error');
    };
  }

  search(fen, depth = 3, maxTimeMs = 4500) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type: 'search', fen, depth, maxTimeMs });
    });
  }

  evaluate(fen) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type: 'eval', fen });
    });
  }

  /**
   * Cancel any in-flight searches by restarting the worker cleanly.
   * No-op when no search is currently running.
   */
  abortAll() {
    if (this.pending.size === 0) return;
    for (const [, entry] of this.pending) {
      entry.reject(new Error('ABORTED'));
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
    }
    this._spawn();
  }

  dispose() {
    for (const [, entry] of this.pending) {
      entry.reject(new Error('ABORTED'));
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
