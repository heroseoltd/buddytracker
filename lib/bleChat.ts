/**
 * Nearby Bluetooth chat — advertise/scan iBeacon fragments for the current party.
 * Web: no-op stub.
 */

export type BleChatStatus = {
  supported: boolean;
  active: boolean;
  nearby: number;
  lastError: string | null;
};

type BleHandlers = {
  onMessage: (msg: {
    userHash: number;
    text: string;
    type: 'free_text' | 'preset';
  }) => void;
  onStatus?: (s: BleChatStatus) => void;
};

export async function startBleChat(_opts: {
  partyId: string;
  userId: string;
  handlers: BleHandlers;
}): Promise<BleChatStatus> {
  return {
    supported: false,
    active: false,
    nearby: 0,
    lastError: 'Bluetooth nearby chat is not available on web.',
  };
}

export async function stopBleChat(): Promise<void> {}

export async function broadcastBleMessage(_opts: {
  text: string;
  type: 'free_text' | 'preset';
}): Promise<boolean> {
  return false;
}

export function getBleChatStatus(): BleChatStatus {
  return {
    supported: false,
    active: false,
    nearby: 0,
    lastError: 'Bluetooth nearby chat is not available on web.',
  };
}

export function subscribeBleChatStatus(fn: (s: BleChatStatus) => void): () => void {
  fn(getBleChatStatus());
  return () => {};
}
