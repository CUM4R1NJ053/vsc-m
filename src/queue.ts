export type QueueItemStatus = 'PENDIENTE' | 'ENVIANDO' | 'ESTADO_DESCONOCIDO';

export interface QueueItem {
  id: string;
  clientRequestId: string;
  sessionUri: string | null;
  text: string;
  status: QueueItemStatus;
  createdAt: number;
  error?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const QUEUE_STORAGE_KEY = 'vsc-mobile-ahp.pending-queue.v1';
export const MAX_PROMPT_LENGTH = 16_000;
export const MAX_QUEUE_ITEMS = 50;

export function makeId(): string {
  // crypto.randomUUID requires Chromium 92+; Android 10 shipped with Chromium 74-77.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isQueueItem(value: unknown): value is QueueItem {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.clientRequestId === 'string' &&
    (v.sessionUri === null || typeof v.sessionUri === 'string') &&
    typeof v.text === 'string' &&
    typeof v.createdAt === 'number' &&
    Number.isFinite(v.createdAt) &&
    (v.error === undefined || typeof v.error === 'string') &&
    (v.status === 'PENDIENTE' || v.status === 'ENVIANDO' || v.status === 'ESTADO_DESCONOCIDO')
  );
}

export function loadQueue(storage: StorageLike = localStorage): QueueItem[] {
  try {
    const raw = storage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // If the OS killed the WebView mid-flight, never assume the send failed cleanly.
    return parsed.filter(isQueueItem).map((item) =>
      item.status === 'ENVIANDO'
        ? { ...item, status: 'ESTADO_DESCONOCIDO', error: 'La app se cerró antes de confirmar el envío.' }
        : item
    );
  } catch {
    return [];
  }
}

export function saveQueue(items: QueueItem[], storage: StorageLike = localStorage): void {
  storage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items));
}

export function enqueuePrompt(
  items: QueueItem[],
  sessionUri: string | null,
  rawText: string,
  idGen: () => string = makeId,
  now: number = Date.now()
): { items: QueueItem[]; item?: QueueItem; error?: string } {
  const text = rawText.trim();
  if (!text) return { items, error: 'Escribe un prompt antes de enviar o encolar.' };
  if (text.length > MAX_PROMPT_LENGTH) {
    return { items, error: `Prompt demasiado largo (máximo ${MAX_PROMPT_LENGTH} caracteres).` };
  }
  if (items.length >= MAX_QUEUE_ITEMS) {
    return { items, error: `Cola llena (máximo ${MAX_QUEUE_ITEMS} elementos).` };
  }
  const item: QueueItem = {
    id: idGen(),
    clientRequestId: idGen(),
    sessionUri: sessionUri && sessionUri.trim() ? sessionUri : null,
    text,
    status: 'PENDIENTE',
    createdAt: now
  };
  return { items: [...items, item], item };
}

export function transitionToSending(
  items: QueueItem[],
  id: string
): { items: QueueItem[]; allowed: boolean } {
  const target = items.find((i) => i.id === id);
  if (!target || target.status !== 'PENDIENTE') {
    return { items, allowed: false };
  }
  return {
    allowed: true,
    items: items.map((i) => (i.id === id ? { ...i, status: 'ENVIANDO', error: undefined } : i))
  };
}

export function markUnknown(items: QueueItem[], id: string, reason: string): QueueItem[] {
  return items.map((i) =>
    i.id === id ? { ...i, status: 'ESTADO_DESCONOCIDO', error: reason } : i
  );
}

export function markAllSendingUnknown(items: QueueItem[], reason: string): QueueItem[] {
  return items.map((i) =>
    i.status === 'ENVIANDO' ? { ...i, status: 'ESTADO_DESCONOCIDO', error: reason } : i
  );
}

export function markPending(items: QueueItem[], id: string, reason?: string): QueueItem[] {
  return items.map((i) =>
    i.id === id ? { ...i, status: 'PENDIENTE', error: reason } : i
  );
}

export function removeQueueItem(items: QueueItem[], id: string): QueueItem[] {
  return items.filter((i) => i.id !== id);
}
