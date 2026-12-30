export type KeyProtocol = 'empty' | 'dallas' | 'cyfral' | 'metakom';

export interface KeySlot {
  id: number;
  label: string;
  protocol: KeyProtocol;
  /** 8 bytes in hex (0..255). For Cyfral/Metakom, bytes 0..3 hold the 32-bit ID. */
  bytes: number[];
  /** RGB color (0..255) displayed on WS2812B when this slot is active. */
  color: [number, number, number];
}

export interface FirmwareConfig {
  brightness: number; // 10..100 %
  autoSleepSec: number; // 8..60 sec
  longPressMs: number; // 600..1500 ms
  rw1990DelayMs: number; // 5..15 ms per bit
  includeCyfral: boolean;
  includeMetakom: boolean;
  includeRw1990: boolean;
}

export const PROTOCOL_BYTE: Record<KeyProtocol, number> = {
  empty: 0x00,
  dallas: 0x01,
  cyfral: 0x02,
  metakom: 0x03,
};

export const PROTOCOL_LABEL: Record<KeyProtocol, string> = {
  empty: 'Пусто',
  dallas: 'Dallas DS1990A',
  cyfral: 'Cyfral DC-2000',
  metakom: 'Metakom MK2003',
};

export const DEFAULT_CONFIG: FirmwareConfig = {
  brightness: 35,
  autoSleepSec: 15,
  longPressMs: 850,
  rw1990DelayMs: 10,
  includeCyfral: true,
  includeMetakom: true,
  includeRw1990: true,
};

/** Compute standard Dallas/Maxim 1-Wire CRC-8 (poly x^8 + x^5 + x^4 + 1, reflected 0x8C). */
export function dallasCrc8(data: number[]): number {
  let crc = 0x00;
  for (let i = 0; i < data.length; i++) {
    let b = data[i] & 0xff;
    for (let j = 0; j < 8; j++) {
      const mix = (crc ^ b) & 0x01;
      crc >>= 1;
      if (mix) crc ^= 0x8c;
      b >>= 1;
    }
  }
  return crc & 0xff;
}

export function withDallasCrc(bytes: number[]): number[] {
  const out = [...bytes.slice(0, 7).map((b) => b & 0xff)];
  while (out.length < 7) out.push(0x00);
  out[0] = 0x01; // DS1990A family code
  out.push(dallasCrc8(out));
  return out;
}

export function isValidDallasKey(bytes: number[]): boolean {
  if (bytes.length < 8) return false;
  return dallasCrc8(bytes.slice(0, 7)) === (bytes[7] & 0xff);
}

export function formatHexByte(b: number): string {
  return (b & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

export function formatKeyBytes(bytes: number[], protocol: KeyProtocol): string {
  if (protocol === 'empty') return 'FF FF FF FF FF FF FF FF';
  const count = protocol === 'dallas' ? 8 : 4;
  return bytes.slice(0, count).map(formatHexByte).join(' ');
}

export function parseHexInput(input: string, maxLen = 8): number[] | null {
  const cleaned = input.replace(/[^0-9a-fA-F]/g, '');
  if (cleaned.length === 0 || cleaned.length % 2 !== 0) return null;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length && out.length < maxLen; i += 2) {
    out.push(parseInt(cleaned.slice(i, i + 2), 16));
  }
  while (out.length < 8) out.push(0x00);
  return out;
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${formatHexByte(r)}${formatHexByte(g)}${formatHexByte(b)}`;
}

export function scaleBrightness(
  [r, g, b]: [number, number, number],
  brightnessPct: number
): [number, number, number] {
  const k = Math.max(0.05, Math.min(1, brightnessPct / 100));
  return [Math.round(r * k), Math.round(g * k), Math.round(b * k)];
}

/** 7 EEPROM user slots × 9 bytes = 63 bytes (0x00..0x3E), last_slot at 0x3F (64/64 bytes EEPROM). */
export const DEFAULT_EEPROM_SLOTS: KeySlot[] = [
  {
    id: 0,
    label: 'Подъезд (дом)',
    protocol: 'dallas',
    bytes: withDallasCrc([0x01, 0x3a, 0x8f, 0x12, 0x05, 0x00, 0x00]),
    color: [0x00, 0x00, 0xff], // Чистый синий (0x03)
  },
  {
    id: 1,
    label: 'Офис / шлагбаум',
    protocol: 'dallas',
    bytes: withDallasCrc([0x01, 0x7c, 0x44, 0xe1, 0x19, 0x00, 0x00]),
    color: [0x00, 0xff, 0x00], // Чистый зелёный (0x30)
  },
  {
    id: 2,
    label: 'Домофон Cyfral',
    protocol: 'cyfral',
    bytes: [0x12, 0x34, 0x56, 0x78, 0x00, 0x00, 0x00, 0x00],
    color: [0x00, 0xff, 0xff], // Бирюзовый (0x33)
  },
  {
    id: 3,
    label: 'Домофон Metakom',
    protocol: 'metakom',
    bytes: [0xaa, 0xbb, 0xcc, 0xdd, 0x00, 0x00, 0x00, 0x00],
    color: [0xff, 0xaa, 0x00], // Янтарно-жёлтый (0x2C)
  },
  {
    id: 4,
    label: 'Слот для копии RW1990',
    protocol: 'empty',
    bytes: [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
    color: [0xaa, 0x00, 0xff], // Фиолетовый (0x0B)
  },
  {
    id: 5,
    label: 'Запасной слот 6',
    protocol: 'empty',
    bytes: [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
    color: [0xff, 0x00, 0xff], // Пурпурный (0x0F)
  },
  {
    id: 6,
    label: 'Запасной слот 7',
    protocol: 'empty',
    bytes: [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
    color: [0xff, 0xff, 0xff], // Белый (0x3F)
  },
];

/** 2 default pre-programmed Universal keys (Вездеходы) stored in Flash .db table to fit 1 KB ATtiny13 Flash with continuous mode/slot indication. */
export const DEFAULT_UNIVERSAL_KEYS: KeySlot[] = [
  {
    id: 0,
    label: 'Dallas FF-универсал (Vizit)',
    protocol: 'dallas',
    bytes: [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x2f],
    color: [0xff, 0x30, 0x30],
  },
  {
    id: 1,
    label: 'Metakom универсал #1',
    protocol: 'metakom',
    bytes: [0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00],
    color: [0xd0, 0x20, 0xff],
  },
];

/** Build raw 64-byte EEPROM image matching the ATtiny13 7-slot layout (0x00..0x3E + 0x3F last_slot). */
export function buildEepromImage(slots: KeySlot[], lastSlot = 0): number[] {
  const mem = new Array<number>(64).fill(0xff);
  for (let i = 0; i < 7; i++) {
    const base = i * 9;
    const slot = slots[i];
    if (!slot || slot.protocol === 'empty') {
      mem[base] = 0x00;
      for (let j = 0; j < 8; j++) mem[base + 1 + j] = 0xff;
    } else {
      mem[base] = PROTOCOL_BYTE[slot.protocol];
      for (let j = 0; j < 8; j++) mem[base + 1 + j] = (slot.bytes[j] ?? 0x00) & 0xff;
    }
  }
  mem[0x3f] = Math.max(0, Math.min(6, lastSlot)); // last active slot (0..6)
  return mem;
}

/** Generate standard Intel HEX file string for avrdude. */
export function generateIntelHex(bytes: number[], bytesPerLine = 16): string {
  const lines: string[] = [];
  for (let addr = 0; addr < bytes.length; addr += bytesPerLine) {
    const chunk = bytes.slice(addr, addr + bytesPerLine);
    const len = chunk.length;
    const hi = (addr >> 8) & 0xff;
    const lo = addr & 0xff;
    const record = [len, hi, lo, 0x00, ...chunk.map((b) => b & 0xff)];
    const sum = record.reduce((acc, v) => (acc + v) & 0xff, 0);
    const checksum = ((~sum + 1) & 0xff);
    lines.push(
      ':' +
        record.map(formatHexByte).join('') +
        formatHexByte(checksum)
    );
  }
  lines.push(':00000001FF');
  return lines.join('\n') + '\n';
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
