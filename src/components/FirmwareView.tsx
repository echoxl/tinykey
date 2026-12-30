import React, { useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FileCode2, FileTerminal, SlidersHorizontal } from 'lucide-react';
import { GeneratedFirmware } from '../firmware/asmGenerator';
import {
  FirmwareConfig,
  KeySlot,
  buildEepromImage,
  downloadTextFile,
  generateIntelHex,
} from '../firmware/types';

interface FirmwareViewProps {
  firmware: GeneratedFirmware;
  config: FirmwareConfig;
  eepromSlots: KeySlot[];
  onChangeConfig: (next: FirmwareConfig) => void;
}

const AVR_DIRECTIVES = new Set([
  '.include',
  '.equ',
  '.def',
  '.dseg',
  '.cseg',
  '.eseg',
  '.org',
  '.byte',
  '.db',
]);

const AVR_MNEMONICS = new Set([
  'rjmp',
  'rcall',
  'ret',
  'reti',
  'ldi',
  'mov',
  'ld',
  'st',
  'lds',
  'sts',
  'lpm',
  'in',
  'out',
  'sbi',
  'cbi',
  'sbic',
  'sbis',
  'sbrc',
  'sbrs',
  'clr',
  'com',
  'inc',
  'dec',
  'add',
  'adc',
  'eor',
  'ori',
  'subi',
  'lsl',
  'lsr',
  'ror',
  'cp',
  'cpi',
  'breq',
  'brne',
  'brlo',
  'brcs',
  'tst',
  'clc',
  'sec',
  'cli',
  'sei',
  'sleep',
  'nop',
  'push',
  'pop',
]);

function renderHighlightedLine(line: string): React.ReactNode {
  const commentIdx = line.indexOf(';');
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : '';

  const nodes: React.ReactNode[] = [];
  if (codePart.length > 0) {
    const trimmed = codePart.trimStart();
    const indent = codePart.slice(0, codePart.length - trimmed.length);
    if (indent) nodes.push(indent);

    if (/^[A-Za-z_][A-Za-z0-9_]*:/.test(trimmed)) {
      const colonIdx = trimmed.indexOf(':');
      nodes.push(
        <span key="lbl" className="text-[#F2CC60] font-medium">
          {trimmed.slice(0, colonIdx + 1)}
        </span>
      );
      if (colonIdx + 1 < trimmed.length) {
        nodes.push(trimmed.slice(colonIdx + 1));
      }
    } else {
      const tokens = trimmed.match(/(\.[A-Za-z]+|"[^"]*"|0x[0-9A-Fa-f]+|[A-Za-z_][A-Za-z0-9_]*|\d+|[^A-Za-z0-9_"]+)/g) ?? [trimmed];
      tokens.forEach((tok, i) => {
        const lower = tok.toLowerCase();
        if (AVR_DIRECTIVES.has(lower)) {
          nodes.push(
            <span key={i} className="text-[#D2A8FF]">
              {tok}
            </span>
          );
        } else if (AVR_MNEMONICS.has(lower)) {
          nodes.push(
            <span key={i} className="text-[#79C0FF]">
              {tok}
            </span>
          );
        } else if (/^0x[0-9A-Fa-f]+$/.test(tok) || /^\d+$/.test(tok)) {
          nodes.push(
            <span key={i} className="text-[#A5D6FF]">
              {tok}
            </span>
          );
        } else if (/^"[^"]*"$/.test(tok)) {
          nodes.push(
            <span key={i} className="text-[#7EE787]">
              {tok}
            </span>
          );
        } else if (/^(r\d+|r_[a-z_]+|XL|ZL|ZH)$/i.test(tok)) {
          nodes.push(
            <span key={i} className="text-[#FFA657]">
              {tok}
            </span>
          );
        } else {
          nodes.push(tok);
        }
      });
    }
  }

  if (commentPart) {
    nodes.push(
      <span key="cmt" className="text-[#6E7C8F]">
        {commentPart}
      </span>
    );
  }

  return nodes.length > 0 ? nodes : ' ';
}

export const FirmwareView: React.FC<FirmwareViewProps> = ({
  firmware,
  config,
  eepromSlots,
  onChangeConfig,
}) => {
  const [copied, setCopied] = useState(false);
  const [activeSection, setActiveSection] = useState<string>('header');
  const [showConfig, setShowConfig] = useState(true);
  const codeContainerRef = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => firmware.code.split('\n'), [firmware.code]);
  const flashPct = Math.min(100, Math.round((firmware.flashUsed / firmware.flashTotal) * 100));
  const isOverflow = firmware.flashUsed > firmware.flashTotal;

  const sectionLineMap = useMemo(() => {
    const map: Record<string, number> = {};
    firmware.sections.forEach((sec) => {
      const idx = lines.findIndex((l) => l.includes(sec.marker));
      if (idx >= 0) map[sec.id] = idx;
    });
    return map;
  }, [firmware.sections, lines]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(firmware.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = firmware.code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadEeprom = () => {
    const img = buildEepromImage(eepromSlots, 0);
    downloadTextFile('eeprom.hex', generateIntelHex(img));
  };

  const jumpToSection = (sectionId: string) => {
    setActiveSection(sectionId);
    const lineIdx = sectionLineMap[sectionId];
    if (lineIdx === undefined || !codeContainerRef.current) return;
    const el = codeContainerRef.current.querySelector(`[data-line="${lineIdx}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Memory budget summary bar */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-[#8B98A9]">Flash (ATtiny13)</span>
            <span
              className={`text-xs font-mono tabular-nums ${
                isOverflow ? 'text-[#F85149]' : flashPct > 90 ? 'text-[#D29922]' : 'text-[#3FB950]'
              }`}
            >
              {flashPct}%
            </span>
          </div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E6EDF3]">
            {firmware.flashUsed}{' '}
            <span className="text-sm font-normal text-[#8B98A9]">/ {firmware.flashTotal} Б</span>
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#8B98A9]">
            {firmware.flashWords} / 512 слов{isOverflow ? ' · переполнение' : ''}
          </div>
          <div className="mt-2 h-1.5 w-full bg-[#222D3B] rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                isOverflow ? 'bg-[#F85149]' : flashPct > 90 ? 'bg-[#D29922]' : 'bg-[#2F81F7]'
              }`}
              style={{ width: `${flashPct}%` }}
            />
          </div>
          {isOverflow && (
            <p className="mt-1.5 text-[11px] text-[#F85149] leading-snug">
              Уменьшите число вездеходов (до 3–4) или отключите модуль ниже.
            </p>
          )}
        </div>

        <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-[#8B98A9]">SRAM (буфер + стек)</span>
            <span className="text-xs font-mono tabular-nums text-[#8B98A9]">
              {Math.round((firmware.sramUsed / firmware.sramTotal) * 100)}%
            </span>
          </div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E6EDF3]">
            {firmware.sramUsed}{' '}
            <span className="text-sm font-normal text-[#8B98A9]">/ {firmware.sramTotal} Б</span>
          </div>
          <div className="mt-2.5 h-1.5 w-full bg-[#222D3B] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#3FB950]"
              style={{ width: `${Math.round((firmware.sramUsed / firmware.sramTotal) * 100)}%` }}
            />
          </div>
        </div>

        <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-[#8B98A9]">EEPROM (7 слотов)</span>
            <span className="text-xs font-mono tabular-nums text-[#A371F7]">100%</span>
          </div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E6EDF3]">
            {firmware.eepromUsed}{' '}
            <span className="text-sm font-normal text-[#8B98A9]">/ {firmware.eepromTotal} Б</span>
          </div>
          <div className="mt-2.5 h-1.5 w-full bg-[#222D3B] rounded-full overflow-hidden">
            <div className="h-full bg-[#A371F7]" style={{ width: '100%' }} />
          </div>
        </div>

        <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-4">
          <div className="text-xs text-[#8B98A9]">Такт и Fuse-биты</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E6EDF3]">
            9.6 <span className="text-sm font-normal text-[#8B98A9]">МГц RC</span>
          </div>
          <div className="mt-2 text-xs font-mono tabular-nums text-[#8B98A9]">
            LFUSE {firmware.lfuse} · HFUSE {firmware.hfuse}
          </div>
        </div>
      </div>

      {/* Main layout: Sidebar + Code Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left panel: Config + Section Navigator */}
        <div className="lg:col-span-3 space-y-4">
          {/* Quick firmware options */}
          <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-4">
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              className="w-full flex items-center justify-between text-sm font-semibold text-[#E6EDF3] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#8B98A9]" />
                Параметры сборки
              </span>
              <span className="text-xs font-normal text-[#8B98A9]">
                {showConfig ? 'Скрыть' : 'Показать'}
              </span>
            </button>

            {showConfig && (
              <div className="mt-4 space-y-4">
                <div className="space-y-2.5 text-sm">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#C9D1D9]">Cyfral DC-2000 (PB3)</span>
                    <input
                      type="checkbox"
                      checked={config.includeCyfral}
                      onChange={(e) =>
                        onChangeConfig({ ...config, includeCyfral: e.target.checked })
                      }
                      className="accent-[#2F81F7] w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#C9D1D9]">Metakom MK2003 (PB3)</span>
                    <input
                      type="checkbox"
                      checked={config.includeMetakom}
                      onChange={(e) =>
                        onChangeConfig({ ...config, includeMetakom: e.target.checked })
                      }
                      className="accent-[#2F81F7] w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[#C9D1D9]">Запись RW1990 (PB4)</span>
                    <input
                      type="checkbox"
                      checked={config.includeRw1990}
                      onChange={(e) =>
                        onChangeConfig({ ...config, includeRw1990: e.target.checked })
                      }
                      className="accent-[#2F81F7] w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>

                <div className="pt-3 border-t border-[#222D3B] space-y-3">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#8B98A9]">Яркость WS2812B</span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {config.brightness}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={config.brightness}
                      onChange={(e) =>
                        onChangeConfig({ ...config, brightness: Number(e.target.value) })
                      }
                      className="w-full accent-[#2F81F7] cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#8B98A9]">Удержание кнопки</span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {config.longPressMs} мс
                      </span>
                    </div>
                    <input
                      type="range"
                      min={600}
                      max={1500}
                      step={50}
                      value={config.longPressMs}
                      onChange={(e) =>
                        onChangeConfig({ ...config, longPressMs: Number(e.target.value) })
                      }
                      className="w-full accent-[#2F81F7] cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#8B98A9]">Таймаут авто-сна</span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {config.autoSleepSec} с
                      </span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={60}
                      step={1}
                      value={config.autoSleepSec}
                      onChange={(e) =>
                        onChangeConfig({ ...config, autoSleepSec: Number(e.target.value) })
                      }
                      className="w-full accent-[#2F81F7] cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#8B98A9]">Прожиг RW1990 / бит</span>
                      <span className="font-mono tabular-nums text-[#E6EDF3]">
                        {config.rw1990DelayMs} мс
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={15}
                      step={1}
                      value={config.rw1990DelayMs}
                      onChange={(e) =>
                        onChangeConfig({ ...config, rw1990DelayMs: Number(e.target.value) })
                      }
                      className="w-full accent-[#2F81F7] cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Section index */}
          <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-4">
            <h3 className="text-sm font-semibold text-[#E6EDF3] mb-3">
              Модули прошивки
            </h3>
            <nav className="space-y-1">
              {firmware.sections.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => jumpToSection(sec.id)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                    activeSection === sec.id
                      ? 'bg-[#2F81F7]/15 text-[#79C0FF]'
                      : 'text-[#C9D1D9] hover:bg-[#1C2633]'
                  }`}
                >
                  <span className="truncate text-left">{sec.label}</span>
                  <span className="font-mono tabular-nums text-[#8B98A9] shrink-0">
                    {sec.flashBytes} Б
                  </span>
                </button>
              ))}
            </nav>
          </div>
        </div>

        {/* Right panel: AVR Assembly source */}
        <div className="lg:col-span-9 bg-[#131A23] border border-[#222D3B] rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#222D3B] bg-[#0F151D]">
            <div className="flex items-center gap-2 text-sm min-w-0">
              <FileCode2 className="w-4 h-4 text-[#79C0FF] shrink-0" />
              <span className="font-mono font-medium text-[#E6EDF3] truncate">
                attiny13_key_emu.asm
              </span>
              <span className="text-xs text-[#8B98A9] whitespace-nowrap">
                · {lines.length} строк
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E6EDF3] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#3FB950]" />
                    Скопировано
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Копировать
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile('Makefile', firmware.makefile)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#C9D1D9] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileTerminal className="w-3.5 h-3.5" />
                Makefile
              </button>
              <button
                type="button"
                onClick={handleDownloadEeprom}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#C9D1D9] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                eeprom.hex
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile('attiny13_key_emu.asm', firmware.code)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2F81F7] hover:bg-[#1F6FEB] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Скачать .asm
              </button>
            </div>
          </div>

          <div
            ref={codeContainerRef}
            className="overflow-auto max-h-[680px] bg-[#0B1016] p-4 font-mono text-[12.5px] leading-[1.6]"
          >
            <table className="w-full border-collapse">
              <tbody>
                {lines.map((line, i) => (
                  <tr
                    key={i}
                    data-line={i}
                    className="hover:bg-[#161F2B]/70 transition-colors"
                  >
                    <td className="select-none pr-4 text-right text-[#4D5A6B] tabular-nums w-10 align-top">
                      {i + 1}
                    </td>
                    <td className="whitespace-pre text-[#E6EDF3]">
                      {renderHighlightedLine(line)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
