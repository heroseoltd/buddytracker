/**
 * In-app dialogs and menus. Same call shape as React Native's `Alert.alert`,
 * which is not usable for menus: Android shows at most three buttons and drops
 * the rest silently, and on web it does nothing at all.
 *
 * `showDialog` only queues a request. `DialogHost` (mounted once in the root
 * layout) draws it: one or two buttons as a centred card, three or more as a
 * bottom sheet that lists every option.
 */

export type DialogButton = {
  text?: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
};

export type DialogOptions = {
  /** Tapping outside or pressing Back dismisses. Defaults to true. */
  cancelable?: boolean;
  onDismiss?: () => void;
};

export type DialogRequest = {
  id: number;
  title: string;
  message?: string;
  buttons: DialogButton[];
  options: DialogOptions;
};

type Listener = () => void;

let nextId = 1;
let queue: DialogRequest[] = [];
const listeners = new Set<Listener>();

function emit(): void {
  for (const l of listeners) l();
}

export function showDialog(
  title: string,
  message?: string | null,
  buttons?: DialogButton[] | null,
  options?: DialogOptions | null
): void {
  const list = buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }];
  queue = [
    ...queue,
    {
      id: nextId++,
      title,
      message: message ?? undefined,
      buttons: list,
      options: options ?? {},
    },
  ];
  emit();
}

/** The dialog on screen now, or null. Stable reference until it changes. */
export function getCurrentDialog(): DialogRequest | null {
  return queue[0] ?? null;
}

export function subscribeDialogs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Close a dialog, then run the chosen button. Closing first means a handler
 * that opens another dialog queues it behind nothing.
 */
export function resolveDialog(id: number, button: DialogButton | null): void {
  const current = queue.find((d) => d.id === id);
  if (!current) return;
  queue = queue.filter((d) => d.id !== id);
  emit();
  if (button) button.onPress?.();
  else current.options.onDismiss?.();
}

/** Back button or a tap outside: acts as the cancel button when there is one. */
export function dismissDialog(id: number): void {
  const current = queue.find((d) => d.id === id);
  if (!current) return;
  if (current.options.cancelable === false) return;
  const cancel = current.buttons.find((b) => b.style === 'cancel') ?? null;
  resolveDialog(id, cancel);
}

export function _resetDialogsForTests(): void {
  queue = [];
  nextId = 1;
  listeners.clear();
}
