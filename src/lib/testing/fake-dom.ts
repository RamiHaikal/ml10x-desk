/**
 * Minimal browser stand-ins for the store tests. They live under `testing/` so
 * the coverage include (`src/lib/*.ts`) does not count them as application code.
 */

export type MemoryStorage = {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
};

export function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}

/** Install `window.localStorage`; returns the restore function. */
export function installWindow(storage: MemoryStorage = memoryStorage()) {
  (globalThis as unknown as { window?: unknown }).window = { localStorage: storage };
  return () => {
    delete (globalThis as unknown as { window?: unknown }).window;
  };
}

/** Install `document.documentElement.dataset`; returns the stub and a restore function. */
export function installDocument() {
  const document = { documentElement: { dataset: {} as Record<string, string> } };
  (globalThis as unknown as { document?: unknown }).document = document;
  return {
    document,
    restore: () => {
      delete (globalThis as unknown as { document?: unknown }).document;
    },
  };
}

export type FetchCall = { url: string; init?: RequestInit };

/** Replace `fetch` with a scripted responder and record every call. */
export function installFetch(respond: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
