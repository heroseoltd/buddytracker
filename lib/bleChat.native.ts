/**
 * Nearby Bluetooth chat (native): iBeacon advertise + scan for party-scoped fragments.
 */

import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, State } from 'react-native-ble-plx';

import {
  COMPANY_ID,
  decodeFragment,
  encodeFragment,
  fragmentsToText,
  partyBeaconUuid,
  textToFragments,
  userHashByte,
} from '@/lib/bleChatProtocol';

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

type AdvertiseModule = {
  setCompanyId: (id: number) => void;
  broadcast: (uuid: string, major: number, minor: number) => Promise<void>;
  stopBroadcast: () => Promise<void>;
};

function loadAdvertise(): AdvertiseModule | null {
  try {
    // Optional native module — soft-fail until a rebuild includes it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-ble-advertise') as { default?: AdvertiseModule } & AdvertiseModule;
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

let manager: BleManager | null = null;
let active = false;
let partyId = '';
let userId = '';
let handlers: BleHandlers | null = null;
let lastError: string | null = null;
let nearbyIds = new Set<string>();
let fragBuffers = new Map<string, { count: number; parts: (number[] | null)[]; at: number }>();
const seenKeys = new Set<string>();

const B64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToBytes(b64: string): number[] {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const n =
      (B64.indexOf(clean[i]) << 18) |
      (B64.indexOf(clean[i + 1]) << 12) |
      ((clean[i + 2] === '=' ? 0 : B64.indexOf(clean[i + 2])) << 6) |
      (clean[i + 3] === '=' ? 0 : B64.indexOf(clean[i + 3]));
    out.push((n >> 16) & 0xff);
    if (clean[i + 2] !== '=') out.push((n >> 8) & 0xff);
    if (clean[i + 3] !== '=') out.push(n & 0xff);
  }
  return out;
}

function status(): BleChatStatus {
  return {
    supported: true,
    active,
    nearby: nearbyIds.size,
    lastError,
  };
}

function emitStatus() {
  const s = status();
  handlers?.onStatus?.(s);
  for (const fn of statusListeners) fn(s);
}

const statusListeners = new Set<(s: BleChatStatus) => void>();

export function subscribeBleChatStatus(fn: (s: BleChatStatus) => void): () => void {
  statusListeners.add(fn);
  fn(status());
  return () => {
    statusListeners.delete(fn);
  };
}

async function ensurePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const want: string[] = [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  if (typeof Platform.Version === 'number' && Platform.Version >= 31) {
    want.push(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE
    );
  }
  const res = await PermissionsAndroid.requestMultiple(want as never);
  return Object.values(res).every(
    (v) => v === PermissionsAndroid.RESULTS.GRANTED || v === 'granted'
  );
}

function parseIBeacon(base64: string | null): { uuid: string; major: number; minor: number } | null {
  if (!base64) return null;
  try {
    const bytes = base64ToBytes(base64);
    let start = -1;
    for (let i = 0; i < bytes.length - 23; i++) {
      if (bytes[i] === 0x02 && bytes[i + 1] === 0x15) {
        start = i + 2;
        break;
      }
    }
    if (start < 0 && bytes.length >= 23) {
      if (bytes[2] === 0x02 && bytes[3] === 0x15) start = 4;
    }
    if (start < 0 || start + 20 > bytes.length) return null;
    const hex = bytes
      .slice(start, start + 16)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    const major = (bytes[start + 16] << 8) | bytes[start + 17];
    const minor = (bytes[start + 18] << 8) | bytes[start + 19];
    return { uuid: uuid.toLowerCase(), major, minor };
  } catch {
    return null;
  }
}

function ingestFragment(deviceId: string, major: number, minor: number) {
  const f = decodeFragment(major, minor);
  const key = `${deviceId}:${f.userHash}:${f.fragCount}`;
  let buf = fragBuffers.get(key);
  if (!buf || buf.count !== f.fragCount) {
    buf = { count: f.fragCount, parts: Array.from({ length: f.fragCount }, () => null), at: Date.now() };
    fragBuffers.set(key, buf);
  }
  buf.parts[f.fragIndex] = [f.byteA, f.byteB];
  buf.at = Date.now();

  if (buf.parts.some((p) => p == null)) return;

  const bytes = buf.parts.flatMap((p) => p!);
  const text = fragmentsToText(bytes).trim();
  fragBuffers.delete(key);
  if (!text) return;

  const dedupe = `${f.userHash}:${text}`;
  if (seenKeys.has(dedupe)) return;
  seenKeys.add(dedupe);
  if (seenKeys.size > 200) {
    const first = seenKeys.values().next().value;
    if (first) seenKeys.delete(first);
  }

  if (f.userHash === userHashByte(userId)) return;

  handlers?.onMessage({
    userHash: f.userHash,
    text,
    type: 'free_text',
  });
}

async function advertiseFragments(advertise: AdvertiseModule, frags: number[]): Promise<void> {
  const uuid = partyBeaconUuid(partyId);
  const uHash = userHashByte(userId);
  const pairs: number[][] = [];
  for (let i = 0; i < frags.length; i += 2) {
    pairs.push([frags[i], frags[i + 1] ?? 0]);
  }
  const count = Math.min(16, pairs.length);

  advertise.setCompanyId(COMPANY_ID);

  for (let i = 0; i < count; i++) {
    const { major, minor } = encodeFragment({
      userHash: uHash,
      fragIndex: i,
      fragCount: count,
      byteA: pairs[i][0],
      byteB: pairs[i][1],
    });
    try {
      await advertise.stopBroadcast();
    } catch {
      /* ignore */
    }
    await advertise.broadcast(uuid, major, minor);
    await new Promise((r) => setTimeout(r, 350));
  }
}

async function advertisePresence(advertise: AdvertiseModule | null, uuid: string): Promise<void> {
  if (!advertise) return;
  advertise.setCompanyId(COMPANY_ID);
  const { major, minor } = encodeFragment({
    userHash: userHashByte(userId),
    fragIndex: 0,
    fragCount: 1,
    byteA: 0,
    byteB: 0,
  });
  await advertise.broadcast(uuid, major, minor);
}

export async function startBleChat(opts: {
  partyId: string;
  userId: string;
  handlers: BleHandlers;
}): Promise<BleChatStatus> {
  await stopBleChat();
  partyId = opts.partyId;
  userId = opts.userId;
  handlers = opts.handlers;
  lastError = null;

  const okPerm = await ensurePermissions();
  if (!okPerm) {
    lastError = 'Bluetooth permission denied';
    emitStatus();
    return status();
  }

  try {
    manager = new BleManager();
    const state = await manager.state();
    if (state !== State.PoweredOn) {
      lastError = 'Turn on Bluetooth to use nearby chat';
      emitStatus();
      return status();
    }

    const expectUuid = partyBeaconUuid(partyId).toLowerCase();
    nearbyIds = new Set();
    active = true;
    emitStatus();

    const advertise = loadAdvertise();
    try {
      await advertisePresence(advertise, expectUuid);
    } catch (e) {
      lastError = e instanceof Error ? e.message : 'Advertise failed (scan still works)';
    }

    manager.startDeviceScan(null, { allowDuplicates: true }, (error, device) => {
      if (error || !device) return;
      const parsed = parseIBeacon(device.manufacturerData);
      if (!parsed) return;
      if (parsed.uuid !== expectUuid) return;

      nearbyIds.add(device.id);
      emitStatus();

      const f = decodeFragment(parsed.major, parsed.minor);
      if (f.fragCount === 1 && f.byteA === 0 && f.byteB === 0) return;

      ingestFragment(device.id, parsed.major, parsed.minor);
    });

    return status();
  } catch (e) {
    lastError = e instanceof Error ? e.message : 'BLE failed';
    active = false;
    emitStatus();
    return status();
  }
}

export async function stopBleChat(): Promise<void> {
  active = false;
  try {
    manager?.stopDeviceScan();
    manager?.destroy();
  } catch {
    /* ignore */
  }
  manager = null;
  const advertise = loadAdvertise();
  try {
    await advertise?.stopBroadcast();
  } catch {
    /* ignore */
  }
  nearbyIds = new Set();
  fragBuffers = new Map();
  emitStatus();
}

export async function broadcastBleMessage(opts: {
  text: string;
  type: 'free_text' | 'preset';
}): Promise<boolean> {
  if (!active || !partyId) return false;
  const text = opts.text.trim().slice(0, 32);
  if (!text) return false;
  const advertise = loadAdvertise();
  if (!advertise) {
    lastError = 'BLE advertise unavailable — rebuild the native app';
    emitStatus();
    return false;
  }
  try {
    const frags = textToFragments(text);
    await advertiseFragments(advertise, frags);
    await advertisePresence(advertise, partyBeaconUuid(partyId));
    return true;
  } catch (e) {
    lastError = e instanceof Error ? e.message : 'Broadcast failed';
    emitStatus();
    return false;
  }
}

export function getBleChatStatus(): BleChatStatus {
  return status();
}
