/**
 * Compact BLE envelope for nearby party chat (iBeacon major/minor + party UUID).
 * Payload is tiny — presets and short free text only.
 */

import { PRESET_MESSAGES } from '@/lib/mockData';
import type { Message, MessageType } from '@/types/party';

const COMPANY_ID = 0x00e0;

/** Deterministic iBeacon UUID for a party (v5-ish from party id). */
export function partyBeaconUuid(partyId: string): string {
  const hex = fnvHex(partyId, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function userHashByte(userId: string): number {
  return fnv1a(userId) & 0xff;
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function fnvHex(s: string, len: number): string {
  let out = '';
  let seed = s;
  while (out.length < len) {
    const h = fnv1a(seed).toString(16).padStart(8, '0');
    out += h;
    seed = h + seed;
  }
  return out.slice(0, len);
}

export type BleChatPacket = {
  partyId: string;
  userId: string;
  msgId: string;
  text: string;
  type: MessageType;
  createdAt: number;
};

/** Encode one fragment into major/minor (16-bit each). */
export function encodeFragment(opts: {
  userHash: number;
  fragIndex: number;
  fragCount: number;
  byteA: number;
  byteB: number;
}): { major: number; minor: number } {
  const fi = Math.max(0, Math.min(15, opts.fragIndex));
  const fc = Math.max(1, Math.min(16, opts.fragCount));
  const major = ((fi & 0xf) << 12) | (((fc - 1) & 0xf) << 8) | (opts.userHash & 0xff);
  const minor = ((opts.byteA & 0xff) << 8) | (opts.byteB & 0xff);
  return { major, minor };
}

export function decodeFragment(
  major: number,
  minor: number
): {
  fragIndex: number;
  fragCount: number;
  userHash: number;
  byteA: number;
  byteB: number;
} {
  return {
    fragIndex: (major >> 12) & 0xf,
    fragCount: ((major >> 8) & 0xf) + 1,
    userHash: major & 0xff,
    byteA: (minor >> 8) & 0xff,
    byteB: minor & 0xff,
  };
}

/** Split text into 2-byte fragments (max 16 → 32 chars). */
export function textToFragments(text: string): number[] {
  const enc = Array.from(new TextEncoder().encode(text.slice(0, 32)));
  if (enc.length % 2 === 1) enc.push(0);
  return enc;
}

export function fragmentsToText(bytes: number[]): string {
  const trimmed = [...bytes];
  while (trimmed.length && trimmed[trimmed.length - 1] === 0) trimmed.pop();
  try {
    return new TextDecoder().decode(Uint8Array.from(trimmed));
  } catch {
    return '';
  }
}

export function presetIndex(text: string): number {
  const i = (PRESET_MESSAGES as readonly string[]).indexOf(text);
  return i;
}

export function messageFromBle(opts: {
  partyId: string;
  userId: string;
  text: string;
  type: MessageType;
  createdAt?: number;
}): Message {
  return {
    id: `ble-${opts.userId.slice(0, 8)}-${opts.createdAt ?? Date.now()}`,
    partyId: opts.partyId,
    userId: opts.userId,
    text: opts.text,
    type: opts.type === 'system' ? 'free_text' : opts.type,
    createdAt: opts.createdAt ?? Date.now(),
    via: 'ble',
  };
}

export { COMPANY_ID };
