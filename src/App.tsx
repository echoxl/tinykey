/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { FirmwareView } from './components/FirmwareView';
import { KeysEditorView } from './components/KeysEditorView';
import { SchematicView } from './components/SchematicView';
import { SimulatorView } from './components/SimulatorView';
import { generateFirmware } from './firmware/asmGenerator';
import {
  DEFAULT_CONFIG,
  DEFAULT_EEPROM_SLOTS,
  DEFAULT_UNIVERSAL_KEYS,
  FirmwareConfig,
  KeySlot,
  downloadTextFile,
} from './firmware/types';

type TabId = 'firmware' | 'simulator' | 'keys' | 'schematic';

const STORAGE_KEY = 'attiny13_key_studio_v1';

interface PersistedState {
  eepromSlots: KeySlot[];
  universalKeys: KeySlot[];
  config: FirmwareConfig;
}

function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        eepromSlots: DEFAULT_EEPROM_SLOTS,
        universalKeys: DEFAULT_UNIVERSAL_KEYS,
        config: DEFAULT_CONFIG,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const savedSlots = Array.isArray(parsed.eepromSlots) ? parsed.eepromSlots : [];
    const eepromSlots =
      savedSlots.length === 7
        ? savedSlots
        : savedSlots.length > 0 && savedSlots.length < 7
        ? [...savedSlots, ...DEFAULT_EEPROM_SLOTS.slice(savedSlots.length)]
        : DEFAULT_EEPROM_SLOTS;
    return {
      eepromSlots,
      universalKeys:
        Array.isArray(parsed.universalKeys) && parsed.universalKeys.length > 0
          ? parsed.universalKeys
          : DEFAULT_UNIVERSAL_KEYS,
      config: { ...DEFAULT_CONFIG, ...(parsed.config ?? {}) },
    };
  } catch {
    return {
      eepromSlots: DEFAULT_EEPROM_SLOTS,
      universalKeys: DEFAULT_UNIVERSAL_KEYS,
      config: DEFAULT_CONFIG,
    };
  }
}

const NAV_ITEMS: { id: TabId; label: string }[] = [
  { id: 'firmware', label: 'Прошивка ASM' },
  { id: 'simulator', label: 'Симулятор' },
  { id: 'keys', label: 'Память и ключи' },
  { id: 'schematic', label: 'Схема и сборка' },
];

export default function App() {
  const initial = useMemo(() => loadState(), []);
  const [tab, setTab] = useState<TabId>('firmware');
  const [eepromSlots, setEepromSlots] = useState<KeySlot[]>(initial.eepromSlots);
  const [universalKeys, setUniversalKeys] = useState<KeySlot[]>(initial.universalKeys);
  const [config, setConfig] = useState<FirmwareConfig>(initial.config);

  useEffect(() => {
    try {
      const payload: PersistedState = { eepromSlots, universalKeys, config };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [eepromSlots, universalKeys, config]);

  const firmware = useMemo(
    () => generateFirmware(eepromSlots, universalKeys, config),
    [eepromSlots, universalKeys, config]
  );

  const handleSaveCapturedKey = (slotIndex: number, bytes: number[]) => {
    setEepromSlots((prev) =>
      prev.map((slot, i) =>
        i === slotIndex
          ? {
              ...slot,
              protocol: 'dallas',
              bytes,
              label: slot.protocol === 'empty' ? `Копия #${slotIndex + 1}` : slot.label,
            }
          : slot
      )
    );
  };

  return (
    <div className="min-h-screen bg-[#0C1117] text-[#E6EDF3] flex flex-col">
      {/* Top Bar Contract: 3 zones, single row */}
      <header className="border-b border-[#222D3B] bg-[#0C1117]/95 backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-5 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <button
            type="button"
            onClick={() => setTab('firmware')}
            className="text-base font-semibold tracking-tight text-[#E6EDF3] whitespace-nowrap shrink-0 cursor-pointer"
          >
            ATtiny13 Key Studio
          </button>

          {/* Zone 2: Navigation links */}
          <nav className="hidden md:flex items-center gap-6">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`py-1 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'text-[#E6EDF3] border-[#2F81F7]'
                      : 'text-[#8B98A9] border-transparent hover:text-[#E6EDF3]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => downloadTextFile('attiny13_key_emu.asm', firmware.code)}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2F81F7] hover:bg-[#1F6FEB] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Скачать .asm
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="md:hidden border-t border-[#1D2733] px-4 flex items-center gap-4 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`py-2.5 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'text-[#E6EDF3] border-[#2F81F7]'
                    : 'text-[#8B98A9] border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-5 py-8 space-y-6">
        <div className="max-w-3xl">
          <h1
            className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#E6EDF3]"
            style={{ textWrap: 'balance' }}
          >
            Прошивка эмулятора-дубликатора для ATtiny13A
          </h1>
          <p className="mt-2 text-sm text-[#8B98A9] leading-relaxed">
            Dallas DS1990A · Cyfral DC-2000 · Metakom MK2003 · Вездеходы во Flash · Чтение и запись RW1990 · EEPROM (7 слотов) · WS2812B с питанием от PB2 · PB0 DIN · PB1 KEY · PB2 VDD · PB3 180 Ом · PB4 DATA
          </p>
        </div>

        {tab === 'firmware' && (
          <FirmwareView
            firmware={firmware}
            config={config}
            eepromSlots={eepromSlots}
            onChangeConfig={setConfig}
          />
        )}

        {tab === 'simulator' && (
          <SimulatorView
            eepromSlots={eepromSlots}
            universalKeys={universalKeys}
            config={config}
            onSaveCapturedKey={handleSaveCapturedKey}
          />
        )}

        {tab === 'keys' && (
          <KeysEditorView
            eepromSlots={eepromSlots}
            universalKeys={universalKeys}
            onChangeEepromSlots={setEepromSlots}
            onChangeUniversalKeys={setUniversalKeys}
          />
        )}

        {tab === 'schematic' && <SchematicView firmware={firmware} />}
      </main>

      <footer className="border-t border-[#1D2733] mt-12">
        <div className="max-w-[1280px] mx-auto px-5 py-5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E7C8F]">
          <span>ATtiny13 Key Studio · AVR Assembler (avra / avrasm2)</span>
          <span className="font-mono tabular-nums">
            9.6 МГц RC · LFUSE {firmware.lfuse} · HFUSE {firmware.hfuse}
          </span>
        </div>
      </footer>
    </div>
  );
}
