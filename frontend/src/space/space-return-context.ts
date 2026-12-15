export interface SpaceReturnContext {
  fromPath: string;
  label: string;
  scrollTop?: number;
  meta?: Record<string, string>;
}

const STORAGE_KEY = "soha.space.return-context";
const ALLOWED_PATH_PREFIXES = ["/home", "/portal", "/inbox", "/assistant", "/chat"];

let memoryContext: SpaceReturnContext | null = null;

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

// Return targets are app routes only. Reject absolute URLs, protocol-relative
// paths, unknown top-level sections, and embedded control characters so a
// tampered sessionStorage entry cannot navigate the WebView elsewhere.
export function isSafeReturnPath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 1024) {
    return false;
  }
  if (!path.startsWith("/")) return false;
  if (path.includes("//")) return false;
  if (hasControlCharacters(path)) return false;

  const pathname = path.split(/[?#]/, 1)[0];
  if (pathname === "/") return true;
  return ALLOWED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeContext(value: unknown): SpaceReturnContext | null {
  if (!isRecord(value)) return null;
  if (typeof value.fromPath !== "string" || !isSafeReturnPath(value.fromPath)) {
    return null;
  }
  if (typeof value.label !== "string" || value.label.trim().length === 0) {
    return null;
  }

  const context: SpaceReturnContext = {
    fromPath: value.fromPath,
    label: value.label,
  };
  if (
    typeof value.scrollTop === "number" &&
    Number.isFinite(value.scrollTop) &&
    value.scrollTop >= 0
  ) {
    context.scrollTop = value.scrollTop;
  }
  if (isRecord(value.meta)) {
    const meta: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value.meta)) {
      if (!key || key.length > 128) continue;
      if (typeof entry !== "string" || entry.length > 512) continue;
      if (Object.keys(meta).length >= 20) break;
      meta[key] = entry;
    }
    if (Object.keys(meta).length > 0) context.meta = meta;
  }
  return context;
}

function sessionStorageOrNull(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function readFromStorage(): SpaceReturnContext | null {
  const storage = sessionStorageOrNull();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeContext(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

function writeToStorage(context: SpaceReturnContext): void {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(context));
  } catch {
    // The in-memory copy below keeps return navigation working when storage
    // is unavailable or full.
  }
}

function removeFromStorage(): void {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage failures; the in-memory copy is still cleared.
  }
}

export function saveSpaceReturnContext(ctx: SpaceReturnContext): void {
  const normalized = normalizeContext(ctx);
  if (!normalized) return;
  memoryContext = normalized;
  writeToStorage(normalized);
}

export function peekSpaceReturnContext(): SpaceReturnContext | null {
  const stored = readFromStorage();
  if (stored) {
    memoryContext = stored;
    return stored;
  }
  return memoryContext;
}

export function consumeSpaceReturnContext(): SpaceReturnContext | null {
  const context = peekSpaceReturnContext();
  clearSpaceReturnContext();
  return context;
}

export function clearSpaceReturnContext(): void {
  memoryContext = null;
  removeFromStorage();
}
