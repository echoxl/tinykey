import React, { useMemo, useState } from 'react';
import { Calculator, Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  DEFAULT_EEPROM_SLOTS,
  DEFAULT_UNIVERSAL_KEYS,
  KeyProtocol,
  KeySlot,
  PROTOCOL_LABEL,
  buildEepromImage,
  dallasCrc8,
  downloadTextFile,
  formatHexByte,
  formatKeyBytes,
  generateIntelHex,
  isValidDallasKey,
  parseHexInput,
  rgbToHex,
  withDallasCrc,
} from '../firmware/types';

interface KeysEditorViewProps {
  eepromSlots: KeySlot[];
  universalKeys: KeySlot[];
  onChangeEepromSlots: (next: KeySlot[]) => void;
  onChangeUniversalKeys: (next: KeySlot[]) => void;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '');
  if (m.length !== 6) return [0x20, 0x80, 0xff];
  return [
    parseInt(m.slice(0, 2), 16),
    parseInt(m.slice(2, 4), 16),
    parseInt(m.slice(4, 6), 16),
  ];
}

export const KeysEditorView: React.FC<KeysEditorViewProps> = ({
  eepromSlots,
  universalKeys,
  onChangeEepromSlots,
  onChangeUniversalKeys,
}) => {
  const [hexDrafts, setHexDrafts] = useState<Record<string, string>>({});
  const [lastSlotDefault, setLastSlotDefault] = useState(0);

  const eepromImage = useMemo(
    () => buildEepromImage(eepromSlots, lastSlotDefault),
    [eepromSlots, lastSlotDefault]
  );

  const updateEepromSlot = (index: number, patch: Partial<KeySlot>) => {
    const next = eepromSlots.map((s, i) => (i === index ? { ...s, ...patch } : s));
    onChangeEepromSlots(next);
  };

  const updateUnivKey = (index: number, patch: Partial<KeySlot>) => {
    const next = universalKeys.map((s, i) => (i === index ? { ...s, ...patch } : s));
    onChangeUniversalKeys(next);
  };

  const handleHexBlur = (
    key: string,
    slot: KeySlot,
    apply: (bytes: number[]) => void
  ) => {
    const raw = hexDrafts[key];
    if (raw === undefined) return;
    const parsed = parseHexInput(raw, slot.protocol === 'dallas' ? 8 : 4);
    if (parsed) {
      apply(parsed);
    }
    setHexDrafts((prev) => {
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  const addUniversalKey = () => {
    if (universalKeys.length >= 12) return;
    onChangeUniversalKeys([
      ...universalKeys,
      {
        id: Date.now(),
        label: `Вездеход #${universalKeys.length + 1}`,
        protocol: 'dallas',
        bytes: withDallasCrc([0x01, 0x01, 0x02, 0x03, 0x04, 0x05, 0x00]),
        color: [0xff, 0x40, 0x20],
      },
    ]);
  };

  const removeUniversalKey = (index: number) => {
    if (universalKeys.length <= 1) return;
    onChangeUniversalKeys(universalKeys.filter((_, i) => i !== index));
  };

  const handleExportEepromHex = () => {
    downloadTextFile('eeprom.hex', generateIntelHex(eepromImage));
  };

  return (
    <div className="space-y-8">
      {/* EEPROM Slots Editor */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#E6EDF3]">
              Ячейки EEPROM (7 слотов × 9 байт = 63 Б + last_slot)
            </h2>
            <p className="mt-1 text-sm text-[#8B98A9]">
              Эти ключи прошиваются в память EEPROM (адреса 0x00..0x3E, байт 0x3F — последний активный слот). В эмуляторе они переключаются коротким нажатием PB1 и перезаписываются при считывании.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeEepromSlots(DEFAULT_EEPROM_SLOTS)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#C9D1D9] bg-[#131A23] hover:bg-[#1C2633] border border-[#222D3B] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Сбросить слоты
            </button>
            <button
              type="button"
              onClick={handleExportEepromHex}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#2F81F7] hover:bg-[#1F6FEB] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Скачать eeprom.hex
            </button>
          </div>
        </div>

        <div className="bg-[#131A23] border border-[#222D3B] rounded-lg overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[#222D3B] text-left text-xs text-[#8B98A9]">
                <th className="py-3 px-4 font-medium">Слот / Адрес</th>
                <th className="py-3 px-3 font-medium">Название</th>
                <th className="py-3 px-3 font-medium">Цвет WS2812B</th>
                <th className="py-3 px-3 font-medium">Протокол</th>
                <th className="py-3 px-3 font-medium">Код ключа (HEX)</th>
                <th className="py-3 px-4 font-medium text-right">CRC-8</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222D3B]">
              {eepromSlots.map((slot, idx) => {
                const draftKey = `ee-${idx}`;
                const displayHex =
                  hexDrafts[draftKey] ?? formatKeyBytes(slot.bytes, slot.protocol);
                const crcOk =
                  slot.protocol === 'dallas' ? isValidDallasKey(slot.bytes) : true;
                const expectedCrc =
                  slot.protocol === 'dallas'
                    ? formatHexByte(dallasCrc8(slot.bytes.slice(0, 7)))
                    : '—';

                return (
                  <tr key={slot.id} className="hover:bg-[#19222E]/60 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-medium text-[#E6EDF3]">Слот {idx + 1}</div>
                      <div className="text-xs font-mono tabular-nums text-[#8B98A9]">
                        0x{formatHexByte(idx * 9)}–0x{formatHexByte(idx * 9 + 8)}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="text"
                        value={slot.label}
                        onChange={(e) =>
                          updateEepromSlot(idx, { label: e.target.value })
                        }
                        className="w-full bg-[#0C1117] border border-[#222D3B] rounded-md px-2.5 py-1.5 text-sm text-[#E6EDF3] focus:outline-none focus:border-[#2F81F7]"
                      />
                    </td>
                    <td className="py-3 px-3">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="color"
                          value={rgbToHex(slot.color)}
                          onChange={(e) =>
                            updateEepromSlot(idx, { color: hexToRgb(e.target.value) })
                          }
                          className="w-8 h-7 rounded bg-transparent border-0 cursor-pointer"
                        />
                        <span className="font-mono text-xs tabular-nums text-[#8B98A9]">
                          {rgbToHex(slot.color).toUpperCase()}
                        </span>
                      </label>
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={slot.protocol}
                        onChange={(e) =>
                          updateEepromSlot(idx, {
                            protocol: e.target.value as KeyProtocol,
                          })
                        }
                        className="bg-[#0C1117] border border-[#222D3B] rounded-md px-2.5 py-1.5 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#2F81F7] cursor-pointer"
                      >
                        <option value="dallas">{PROTOCOL_LABEL.dallas}</option>
                        <option value="cyfral">{PROTOCOL_LABEL.cyfral}</option>
                        <option value="metakom">{PROTOCOL_LABEL.metakom}</option>
                        <option value="empty">{PROTOCOL_LABEL.empty}</option>
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="text"
                        disabled={slot.protocol === 'empty'}
                        value={displayHex}
                        onChange={(e) =>
                          setHexDrafts((p) => ({ ...p, [draftKey]: e.target.value }))
                        }
                        onBlur={() =>
                          handleHexBlur(draftKey, slot, (bytes) =>
                            updateEepromSlot(idx, { bytes })
                          )
                        }
                        className="w-56 font-mono text-xs tabular-nums bg-[#0C1117] border border-[#222D3B] rounded-md px-2.5 py-1.5 text-[#E6EDF3] disabled:opacity-40 focus:outline-none focus:border-[#2F81F7]"
                      />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {slot.protocol === 'dallas' ? (
                        <div className="inline-flex items-center gap-2">
                          <span
                            className={`font-mono text-xs tabular-nums ${
                              crcOk ? 'text-[#3FB950]' : 'text-[#F85149]'
                            }`}
                          >
                            {crcOk ? `OK (${expectedCrc})` : `Ош. (${expectedCrc})`}
                          </span>
                          {!crcOk && (
                            <button
                              type="button"
                              title="Пересчитать CRC-8"
                              onClick={() =>
                                updateEepromSlot(idx, {
                                  bytes: withDallasCrc(slot.bytes),
                                })
                              }
                              className="p-1 text-[#79C0FF] hover:bg-[#2F81F7]/15 rounded cursor-pointer"
                            >
                              <Calculator className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="font-mono text-xs text-[#6E7C8F]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Universal Keys (Flash .db) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#E6EDF3]">
              Вездеходы в Flash (.db таблица UNIV_KEYS)
            </h2>
            <p className="mt-1 text-sm text-[#8B98A9]">
              Заранее запрограммированные слоты внутри прошивки (включаются удержанием кнопки при пробуждении). Изменения сразу пересобирают таблицу .db и бюджет Flash.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeUniversalKeys(DEFAULT_UNIVERSAL_KEYS)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#C9D1D9] bg-[#131A23] hover:bg-[#1C2633] border border-[#222D3B] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Сбросить
            </button>
            <button
              type="button"
              onClick={addUniversalKey}
              disabled={universalKeys.length >= 12}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить ключ
            </button>
          </div>
        </div>

        <div className="bg-[#131A23] border border-[#222D3B] rounded-lg overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[740px]">
            <thead>
              <tr className="border-b border-[#222D3B] text-left text-xs text-[#8B98A9]">
                <th className="py-3 px-4 font-medium">Индекс</th>
                <th className="py-3 px-3 font-medium">Описание</th>
                <th className="py-3 px-3 font-medium">Протокол</th>
                <th className="py-3 px-3 font-medium">Код ключа (HEX)</th>
                <th className="py-3 px-3 font-medium text-right">CRC-8</th>
                <th className="py-3 px-4 font-medium text-right">Действие</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222D3B]">
              {universalKeys.map((k, idx) => {
                const draftKey = `univ-${k.id}`;
                const displayHex =
                  hexDrafts[draftKey] ?? formatKeyBytes(k.bytes, k.protocol);
                const crcOk =
                  k.protocol === 'dallas' ? isValidDallasKey(k.bytes) : true;
                const expectedCrc =
                  k.protocol === 'dallas'
                    ? formatHexByte(dallasCrc8(k.bytes.slice(0, 7)))
                    : '—';

                return (
                  <tr key={k.id} className="hover:bg-[#19222E]/60 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-[#8B98A9]">
                      [{idx}]
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="text"
                        value={k.label}
                        onChange={(e) =>
                          updateUnivKey(idx, { label: e.target.value })
                        }
                        className="w-full bg-[#0C1117] border border-[#222D3B] rounded-md px-2.5 py-1.5 text-sm text-[#E6EDF3] focus:outline-none focus:border-[#2F81F7]"
                      />
                    </td>
                    <td className="py-3 px-3">
                      <select
                        value={k.protocol}
                        onChange={(e) =>
                          updateUnivKey(idx, {
                            protocol: e.target.value as KeyProtocol,
                          })
                        }
                        className="bg-[#0C1117] border border-[#222D3B] rounded-md px-2.5 py-1.5 text-xs text-[#E6EDF3] focus:outline-none focus:border-[#2F81F7] cursor-pointer"
                      >
                        <option value="dallas">{PROTOCOL_LABEL.dallas}</option>
                        <option value="cyfral">{PROTOCOL_LABEL.cyfral}</option>
                        <option value="metakom">{PROTOCOL_LABEL.metakom}</option>
                      </select>
                    </td>
                    <td className="py-3 px-3">
                      <input
                        type="text"
                        value={displayHex}
                        onChange={(e) =>
                          setHexDrafts((p) => ({ ...p, [draftKey]: e.target.value }))
                        }
                        onBlur={() =>
                          handleHexBlur(draftKey, k, (bytes) =>
                            updateUnivKey(idx, { bytes })
                          )
                        }
                        className="w-56 font-mono text-xs tabular-nums bg-[#0C1117] border border-[#222D3B] rounded-md px-2.5 py-1.5 text-[#E6EDF3] focus:outline-none focus:border-[#2F81F7]"
                      />
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {k.protocol === 'dallas' ? (
                        <div className="inline-flex items-center gap-2">
                          <span
                            className={`font-mono text-xs tabular-nums ${
                              crcOk ? 'text-[#3FB950]' : 'text-[#F85149]'
                            }`}
                          >
                            {crcOk ? `OK (${expectedCrc})` : `Ош. (${expectedCrc})`}
                          </span>
                          {!crcOk && (
                            <button
                              type="button"
                              onClick={() =>
                                updateUnivKey(idx, { bytes: withDallasCrc(k.bytes) })
                              }
                              className="p-1 text-[#79C0FF] hover:bg-[#2F81F7]/15 rounded cursor-pointer"
                            >
                              <Calculator className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="font-mono text-xs text-[#6E7C8F]">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={universalKeys.length <= 1}
                        onClick={() => removeUniversalKey(idx)}
                        className="p-1.5 text-[#8B98A9] hover:text-[#F85149] disabled:opacity-30 rounded transition-colors cursor-pointer"
                        title="Удалить ключ"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 64-byte EEPROM Hex Map */}
      <section className="bg-[#131A23] border border-[#222D3B] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#E6EDF3]">
              Карта памяти EEPROM (64/64 байта, 0x00–0x3F)
            </h3>
            <p className="text-xs text-[#8B98A9] mt-0.5">
              Адреса 0x00–0x3E заняты 7 слотами (по 9 байт каждый). Байт 0x3F хранит номер последнего активного слота (0–6); при чистом МК (0xFF) автоматически выбирается слот 1.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-[#C9D1D9]">
            <span>Стартовый слот (0x3F):</span>
            <select
              value={lastSlotDefault}
              onChange={(e) => setLastSlotDefault(Number(e.target.value))}
              className="bg-[#0C1117] border border-[#222D3B] rounded-md px-2 py-1 text-xs font-mono text-[#E6EDF3] cursor-pointer"
            >
              {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  0x0{n} (Слот {n + 1})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="overflow-x-auto bg-[#0B1016] border border-[#222D3B] rounded-md p-4 font-mono text-xs tabular-nums">
          {[0, 16, 32, 48].map((rowAddr) => (
            <div key={rowAddr} className="flex items-center gap-4 py-1 whitespace-nowrap">
              <span className="text-[#6E7C8F] w-10 shrink-0">
                0x{formatHexByte(rowAddr)}
              </span>
              <div className="flex items-center gap-1.5">
                {eepromImage.slice(rowAddr, rowAddr + 16).map((byteVal, col) => {
                  const addr = rowAddr + col;
                  const isSlotType = addr < 63 && addr % 9 === 0;
                  const isLast = addr === 0x3f;
                  return (
                    <span
                      key={addr}
                      title={`0x${formatHexByte(addr)}: 0x${formatHexByte(byteVal)}`}
                      className={`px-1 py-0.5 rounded ${
                        isLast
                          ? 'bg-[#2F81F7]/25 text-[#79C0FF]'
                          : isSlotType
                          ? 'bg-[#D29922]/20 text-[#F2CC60]'
                          : 'text-[#C9D1D9]'
                      }`}
                    >
                      {formatHexByte(byteVal)}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#8B98A9]">
          <span className="text-[#F2CC60]">Тип протокола (начало слота, шаг 9 байт)</span>
          <span className="text-[#C9D1D9]">Данные ключа (8 байт)</span>
          <span className="text-[#79C0FF]">0x3F: last_slot (0..6)</span>
        </div>
      </section>
    </div>
  );
};
