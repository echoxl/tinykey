import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Radio, ScanLine, Upload } from 'lucide-react';
import {
  FirmwareConfig,
  KeySlot,
  PROTOCOL_LABEL,
  formatKeyBytes,
  parseHexInput,
  rgbToHex,
  withDallasCrc,
} from '../firmware/types';

type SimMode = 'sleep' | 'emu_ee' | 'univ' | 'read' | 'write_rw';
type WaveKind = 'sleep' | 'ws2812' | 'dallas' | 'cyfral' | 'metakom' | 'rw1990';

interface LogEntry {
  id: number;
  time: string;
  text: string;
  tone: 'neutral' | 'ok' | 'warn' | 'err';
}

interface SimulatorViewProps {
  eepromSlots: KeySlot[];
  universalKeys: KeySlot[];
  config: FirmwareConfig;
  onSaveCapturedKey: (slotIndex: number, bytes: number[]) => void;
}

const MODE_LABELS: Record<SimMode, string> = {
  sleep: 'Сон (Power-Down)',
  emu_ee: 'Эмуляция из EEPROM',
  univ: 'Вездеходы (Flash)',
  read: 'Считывание ключа (1-Wire)',
  write_rw: 'Запись на RW1990',
};

function nowStamp(): string {
  const d = new Date();
  return `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export const SimulatorView: React.FC<SimulatorViewProps> = ({
  eepromSlots,
  universalKeys,
  config,
  onSaveCapturedKey,
}) => {
  const [mode, setMode] = useState<SimMode>('sleep');
  const [lastEeSlot, setLastEeSlot] = useState(0);
  const [activeSlot, setActiveSlot] = useState(0);
  const [pb2On, setPb2On] = useState(false);
  const [pb3Active, setPb3Active] = useState(false);
  const [pb4Pulse, setPb4Pulse] = useState(false);
  const [keyPressed, setKeyPressed] = useState(false);
  const [holdPct, setHoldPct] = useState(0);
  const [ledRgb, setLedRgb] = useState<[number, number, number] | null>(null);
  const [waveKind, setWaveKind] = useState<WaveKind>('sleep');
  const [sampleKeyHex, setSampleKeyHex] = useState('01 5B 2E 94 0A 00 00 8B');
  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 1,
      time: nowStamp(),
      text: 'МК в глубоком сне Power-Down (PB2=0, WS2812B обесточен). Нажмите кнопку PB1 для пробуждения.',
      tone: 'neutral',
    },
  ]);

  const blinkTimerRef = useRef<number[]>([]);
  const holdStartRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);
  const logSeqRef = useRef(2);

  const addLog = useCallback((text: string, tone: LogEntry['tone'] = 'neutral') => {
    const id = logSeqRef.current++;
    setLogs((prev) => [{ id, time: nowStamp(), text, tone }, ...prev.slice(0, 14)]);
  }, []);

  const clearBlinks = useCallback(() => {
    blinkTimerRef.current.forEach((t) => window.clearTimeout(t));
    blinkTimerRef.current = [];
  }, []);

  const playBlinkSequence = useCallback(
    (
      rgb: [number, number, number],
      count = 1,
      onMs = 140,
      offMs = 140,
      nextWave?: WaveKind,
      restore?: { rgb: [number, number, number]; count: number }
    ) => {
      clearBlinks();
      if (nextWave) setWaveKind(nextWave);
      let cursor = 0;
      const schedule = (color: [number, number, number], n: number) => {
        for (let i = 0; i < n; i++) {
          const tDark = window.setTimeout(() => {
            setLedRgb(null);
            setPb2On(false);
          }, cursor);
          cursor += offMs;
          blinkTimerRef.current.push(tDark);
          const tOn = window.setTimeout(() => {
            setPb2On(true);
            setLedRgb(color);
          }, cursor);
          cursor += onMs;
          blinkTimerRef.current.push(tOn);
        }
      };
      schedule(rgb, count);
      if (restore) {
        schedule(restore.rgb, restore.count);
      }
    },
    [clearBlinks]
  );

  useEffect(() => {
    return () => {
      clearBlinks();
      if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    };
  }, [clearBlinks]);

  const activeKeyObj: KeySlot | null =
    mode === 'univ'
      ? universalKeys[activeSlot % universalKeys.length] ?? null
      : mode === 'emu_ee' || mode === 'read' || mode === 'write_rw'
      ? eepromSlots[activeSlot % eepromSlots.length] ?? null
      : null;

  const triggerShortPress = useCallback(() => {
    if (mode === 'sleep') {
      const target = lastEeSlot;
      const slot = eepromSlots[target];
      setMode('emu_ee');
      setActiveSlot(target);
      playBlinkSequence(slot.color, target + 1, 140, 100, 'ws2812');
      addLog(
        `Пробуждение (PCINT1): Эмуляция EEPROM, последний слот #${target + 1} (${PROTOCOL_LABEL[slot.protocol]}) — ${target + 1} миг., затем горит до сна.`,
        'ok'
      );
    } else if (mode === 'emu_ee') {
      const next = (activeSlot + 1) % eepromSlots.length;
      const slot = eepromSlots[next];
      setActiveSlot(next);
      setLastEeSlot(next);
      playBlinkSequence(slot.color, next + 1, 140, 100, 'ws2812');
      addLog(
        `Короткое нажатие: слот EEPROM #${next + 1} «${slot.label}» — ${next + 1} миг., затем горит до сна (0x3F).`,
        'neutral'
      );
    } else if (mode === 'univ') {
      const next = (activeSlot + 1) % universalKeys.length;
      const k = universalKeys[next];
      setActiveSlot(next);
      playBlinkSequence([0xff, 0x20, 0x20], next + 1, 140, 100, 'ws2812');
      addLog(
        `Вездеход #${next + 1}/${universalKeys.length}: «${k.label}» (${PROTOCOL_LABEL[k.protocol]}) — ${next + 1} красных миг., затем горит до сна.`,
        'warn'
      );
    } else if (mode === 'read') {
      setMode('write_rw');
      playBlinkSequence([0xff, 0x00, 0x90], 1, 180, 100, 'ws2812');
      addLog(
        `Режим ЗАПИСИ RW1990 (пурпурный горит до сна): поднесите болванку для слота #${activeSlot + 1}.`,
        'warn'
      );
    } else if (mode === 'write_rw') {
      setMode('read');
      playBlinkSequence([0xff, 0x55, 0x00], 1, 180, 100, 'ws2812');
      addLog(
        `Режим СЧИТЫВАНИЯ (оранжевый горит до сна): поднесите DS1990A для слота #${activeSlot + 1}.`,
        'neutral'
      );
    }
  }, [activeSlot, addLog, eepromSlots, lastEeSlot, mode, playBlinkSequence, universalKeys]);

  const triggerLongPress = useCallback(() => {
    if (mode === 'sleep') {
      setMode('univ');
      setActiveSlot(0);
      playBlinkSequence([0xff, 0x20, 0x20], 1, 140, 100, 'ws2812');
      addLog(
        `Удержание >= ${config.longPressMs} мс при старте: ВЕЗДЕХОД #1/${universalKeys.length} (красный, 1 миг. и горит до сна).`,
        'warn'
      );
    } else if (mode === 'emu_ee') {
      setMode('read');
      playBlinkSequence([0xff, 0x55, 0x00], 1, 180, 100, 'ws2812');
      addLog(
        `Удержание >= ${config.longPressMs} мс: режим СЧИТЫВАНИЯ в ячейку EEPROM #${activeSlot + 1} (оранжевый горит до сна).`,
        'warn'
      );
    } else {
      const slot = eepromSlots[lastEeSlot];
      setMode('emu_ee');
      setActiveSlot(lastEeSlot);
      playBlinkSequence(slot.color, lastEeSlot + 1, 140, 100, 'ws2812');
      addLog(
        `Удержание: возврат в Эмуляцию EEPROM, слот #${lastEeSlot + 1} («${slot.label}», горит до сна).`,
        'ok'
      );
    }
  }, [activeSlot, addLog, config.longPressMs, eepromSlots, lastEeSlot, mode, playBlinkSequence, universalKeys.length]);

  const enterSleep = useCallback(() => {
    clearBlinks();
    setMode('sleep');
    setLedRgb(null);
    setPb2On(false);
    setPb3Active(false);
    setPb4Pulse(false);
    setWaveKind('sleep');
    addLog(
      `Авто-сон: last_slot=${lastEeSlot} сохранён в EEPROM[0x3F], PB2=0 (WS2812B выкл), PB0=0, Power-Down (<1 мкА).`,
      'neutral'
    );
  }, [addLog, clearBlinks, lastEeSlot]);

  // Tactile press-and-hold on the physical button SVG
  const handleButtonDown = () => {
    setKeyPressed(true);
    holdStartRef.current = performance.now();
    const tick = () => {
      if (holdStartRef.current === null) return;
      const elapsed = performance.now() - holdStartRef.current;
      const pct = Math.min(100, Math.round((elapsed / config.longPressMs) * 100));
      setHoldPct(pct);
      if (elapsed < config.longPressMs) {
        holdRafRef.current = requestAnimationFrame(tick);
      }
    };
    holdRafRef.current = requestAnimationFrame(tick);
  };

  const handleButtonUp = () => {
    if (holdStartRef.current === null) return;
    const elapsed = performance.now() - holdStartRef.current;
    holdStartRef.current = null;
    if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    setKeyPressed(false);
    setHoldPct(0);
    if (elapsed >= config.longPressMs) {
      triggerLongPress();
    } else {
      triggerShortPress();
    }
  };

  const simulateIntercom = () => {
    const k = activeKeyObj ?? eepromSlots[lastEeSlot];
    const targetMode: SimMode = mode === 'sleep' ? 'emu_ee' : mode;
    const targetSlot = mode === 'sleep' ? lastEeSlot : activeSlot;
    if (mode === 'sleep') {
      setMode('emu_ee');
      setActiveSlot(lastEeSlot);
      addLog(
        `Пробуждение по линии PB4 (PCINT4): автоматическая эмуляция слота #${lastEeSlot + 1}.`,
        'ok'
      );
    }
    const steadyRgb: [number, number, number] =
      targetMode === 'univ'
        ? [0xff, 0x20, 0x20]
        : targetMode === 'read'
        ? [0xff, 0x55, 0x00]
        : targetMode === 'write_rw'
        ? [0xff, 0x00, 0x90]
        : eepromSlots[targetSlot]?.color ?? [0x00, 0x00, 0xff];
    const steadyCount = targetMode === 'read' || targetMode === 'write_rw' ? 1 : targetSlot + 1;
    if (!k || k.protocol === 'empty') {
      playBlinkSequence([0xff, 0x10, 0x10], 2, 140, 140, undefined, {
        rgb: steadyRgb,
        count: steadyCount,
      });
      addLog('Слот пуст (TYPE_EMPTY) — на линии PB4 нет ответа.', 'err');
      return;
    }
    if (mode === 'sleep') {
      playBlinkSequence(steadyRgb, steadyCount, 140, 140);
    }
    setPb4Pulse(true);
    if (k.protocol === 'cyfral' || k.protocol === 'metakom') {
      setPb3Active(true);
      setWaveKind(k.protocol);
      addLog(
        `Передача ${PROTOCOL_LABEL[k.protocol]} [${formatKeyBytes(k.bytes, k.protocol)}] через PB3 (резистор 180 Ом на GND).`,
        'ok'
      );
    } else {
      setPb3Active(false);
      setWaveKind('dallas');
      addLog(
        `1-Wire Slave ответ на 0x33: отправлен ROM [${formatKeyBytes(k.bytes, 'dallas')}] по PB4.`,
        'ok'
      );
    }
    window.setTimeout(() => {
      setPb4Pulse(false);
      setPb3Active(false);
    }, 650);
  };

  const simulateReadKey = () => {
    if (mode !== 'read') {
      setMode('read');
      addLog(`Переход в режим СЧИТЫВАНИЯ для ячейки EEPROM #${activeSlot + 1}.`, 'warn');
    }
    const parsed = parseHexInput(sampleKeyHex, 8);
    if (!parsed) {
      playBlinkSequence([0xff, 0x10, 0x10], 2, 140, 140, undefined, {
        rgb: [0xff, 0x55, 0x00],
        count: 1,
      });
      addLog('Неверный HEX-код ключа. Ожидается 8 байт.', 'err');
      return;
    }
    const validKey = withDallasCrc(parsed);
    setSampleKeyHex(formatKeyBytes(validKey, 'dallas'));
    setPb4Pulse(true);
    setWaveKind('dallas');
    onSaveCapturedKey(activeSlot, validKey);
    playBlinkSequence([0x00, 0xff, 0x00], 3, 140, 140, 'dallas', {
      rgb: [0xff, 0x55, 0x00],
      count: 1,
    });
    addLog(
      `Считан DS1990A [${formatKeyBytes(validKey, 'dallas')}], CRC-8 OK → сохранён в EEPROM слот #${activeSlot + 1}.`,
      'ok'
    );
    window.setTimeout(() => setPb4Pulse(false), 500);
  };

  const simulateWriteRw = () => {
    const slot = eepromSlots[activeSlot];
    if (mode !== 'write_rw') {
      setMode('write_rw');
    }
    if (!slot || slot.protocol === 'empty') {
      playBlinkSequence([0xff, 0x10, 0x10], 2, 140, 140, undefined, {
        rgb: [0xff, 0x00, 0x90],
        count: 1,
      });
      addLog(`Слот #${activeSlot + 1} пуст — нечего записывать на RW1990.`, 'err');
      return;
    }
    setPb4Pulse(true);
    setWaveKind('rw1990');
    playBlinkSequence([0x00, 0xff, 0x00], 3, 140, 140, 'rw1990', {
      rgb: [0xff, 0x00, 0x90],
      count: 1,
    });
    addLog(
      `RW1990: 0xD1/0 unlock → 0xD5 + ~ROM (${config.rw1990DelayMs} мс/бит) → 0xD1/1 lock → 0x33 вериф. OK!`,
      'ok'
    );
    window.setTimeout(() => setPb4Pulse(false), 800);
  };

  const ledCssColor = ledRgb ? rgbToHex(ledRgb) : '#1D2733';

  return (
    <div className="space-y-6">
      {/* Main Interactive Bench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Hardware Board Visualization */}
        <div className="lg:col-span-7 bg-[#131A23] border border-[#222D3B] rounded-lg p-6 flex flex-col justify-between gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#E6EDF3]">
                Интерактивный макет ATtiny13A
              </h2>
              <p className="text-xs text-[#8B98A9] mt-0.5">
                Режим: <span className="text-[#E6EDF3] font-medium">{MODE_LABELS[mode]}</span>
                {activeKeyObj && (
                  <>
                    {' · '}Слот #{activeSlot + 1} ({PROTOCOL_LABEL[activeKeyObj.protocol]})
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={enterSleep}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#C9D1D9] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Moon className="w-3.5 h-3.5" />
              Сон (PB2=0)
            </button>
          </div>

          {/* Inline SVG DIP-8 ATtiny13A + WS2812B + KEY */}
          <div className="bg-[#0B1016] border border-[#222D3B] rounded-lg p-4 overflow-x-auto">
            <svg viewBox="0 0 640 240" className="w-full h-auto min-w-[460px]">
              {/* Subtle PCB grid */}
              <defs>
                <radialGradient id="wsGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor={ledRgb ? ledCssColor : 'transparent'} stopOpacity={ledRgb ? 0.9 : 0} />
                  <stop offset="45%" stopColor={ledRgb ? ledCssColor : 'transparent'} stopOpacity={ledRgb ? 0.35 : 0} />
                  <stop offset="100%" stopColor={ledRgb ? ledCssColor : 'transparent'} stopOpacity={0} />
                </radialGradient>
              </defs>

              {/* Traces from MCU left side (pins 1-4) */}
              {/* PB5 RST (pin 1) */}
              <line x1="150" y1="68" x2="220" y2="68" stroke="#3E4C5E" strokeWidth="2.5" />
              {/* PB3 CYF 180Ω (pin 2) */}
              <line x1="115" y1="104" x2="220" y2="104" stroke={pb3Active ? '#F2CC60' : '#3E4C5E'} strokeWidth="2.5" />
              <rect x="65" y="95" width="50" height="18" rx="3" fill="#1C2633" stroke={pb3Active ? '#F2CC60' : '#4D5A6B'} strokeWidth="1.5" />
              <text x="90" y="108" textAnchor="middle" fill={pb3Active ? '#F2CC60' : '#C9D1D9'} fontSize="10" fontFamily="JetBrains Mono">180 Ω</text>
              <line x1="45" y1="104" x2="65" y2="104" stroke={pb3Active ? '#F2CC60' : '#3E4C5E'} strokeWidth="2.5" />
              <line x1="45" y1="104" x2="45" y2="140" stroke={pb3Active ? '#F2CC60' : '#3E4C5E'} strokeWidth="2.5" />
              {/* PB4 DATA (pin 3) */}
              <line x1="45" y1="140" x2="220" y2="140" stroke={pb4Pulse || pb3Active ? '#3FB950' : '#3E4C5E'} strokeWidth="2.5" />
              <circle cx="45" cy="140" r="14" fill="#131A23" stroke={pb4Pulse || pb3Active ? '#3FB950' : '#4D5A6B'} strokeWidth="2" />
              <circle cx="45" cy="140" r="5" fill={pb4Pulse || pb3Active ? '#3FB950' : '#2E3C50'} />
              <text x="45" y="172" textAnchor="middle" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">iButton</text>
              {/* GND (pin 4) */}
              <line x1="150" y1="176" x2="220" y2="176" stroke="#3E4C5E" strokeWidth="2.5" />

              {/* Traces from MCU right side (pins 8-5) */}
              {/* VCC (pin 8) */}
              <line x1="410" y1="68" x2="480" y2="68" stroke="#F85149" strokeOpacity="0.7" strokeWidth="2.5" />
              <text x="488" y="72" fill="#F85149" fontSize="11" fontFamily="JetBrains Mono">VCC 3.3–5V</text>

              {/* PB2 VDD_LED (pin 7) */}
              <polyline points="410,104 495,104 495,112" fill="none" stroke={pb2On ? '#FFA657' : '#3E4C5E'} strokeWidth="2.5" />

              {/* PB1 KEY (pin 6) */}
              <line x1="410" y1="140" x2="442" y2="140" stroke={keyPressed ? '#79C0FF' : '#3E4C5E'} strokeWidth="2.5" />
              <rect x="442" y="128" width="28" height="24" rx="4" fill={keyPressed ? '#2F81F7' : '#1C2633'} stroke={keyPressed ? '#79C0FF' : '#4D5A6B'} strokeWidth="1.5" />
              <text x="456" y="167" textAnchor="middle" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">KEY</text>

              {/* PB0 DIN (pin 5) */}
              <polyline points="410,176 530,176 530,156" fill="none" stroke={ledRgb ? '#79C0FF' : '#3E4C5E'} strokeWidth="2.5" />

              {/* WS2812B LED Package */}
              <circle cx="530" cy="130" r="56" fill="url(#wsGlow)" />
              <rect x="506" y="106" width="48" height="48" rx="6" fill="#1C2633" stroke={pb2On ? '#E6EDF3' : '#3E4C5E'} strokeWidth="1.8" />
              <circle cx="530" cy="130" r="16" fill={ledRgb ? ledCssColor : '#0E141C'} stroke="#3E4C5E" strokeWidth="1.5" />
              <text x="530" y="176" textAnchor="middle" fill="#E6EDF3" fontSize="10" fontFamily="JetBrains Mono">WS2812B</text>
              <text x="530" y="190" textAnchor="middle" fill={pb2On ? '#FFA657' : '#6E7C8F'} fontSize="9.5" fontFamily="JetBrains Mono">
                VDD: {pb2On ? 'ON (5V)' : 'OFF (0V)'}
              </text>

              {/* DIP-8 ATtiny13A Body */}
              <rect x="220" y="42" width="190" height="160" rx="10" fill="#161D26" stroke="#3B485A" strokeWidth="2" />
              <path d="M 300 42 A 15 15 0 0 0 330 42" fill="#0B1016" stroke="#3B485A" strokeWidth="1.5" />
              <circle cx="242" cy="64" r="4" fill="#3B485A" />
              <text x="315" y="114" textAnchor="middle" fill="#E6EDF3" fontSize="15" fontWeight="600" fontFamily="JetBrains Mono">ATtiny13A</text>
              <text x="315" y="133" textAnchor="middle" fill="#8B98A9" fontSize="10.5" fontFamily="JetBrains Mono">9.6 MHz · DIP-8</text>
              <text x="315" y="152" textAnchor="middle" fill="#6E7C8F" fontSize="9.5" fontFamily="JetBrains Mono">
                {mode === 'sleep' ? 'POWER-DOWN' : 'ACTIVE RUN'}
              </text>

              {/* Left pin labels */}
              <text x="208" y="72" textAnchor="end" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">1 PB5 RST</text>
              <text x="208" y="108" textAnchor="end" fill={pb3Active ? '#F2CC60' : '#C9D1D9'} fontSize="10" fontFamily="JetBrains Mono">2 PB3 CYF</text>
              <text x="208" y="144" textAnchor="end" fill={pb4Pulse ? '#3FB950' : '#C9D1D9'} fontSize="10" fontFamily="JetBrains Mono">3 PB4 DATA</text>
              <text x="208" y="180" textAnchor="end" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">4 GND</text>

              {/* Right pin labels */}
              <text x="422" y="72" textAnchor="start" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">8 VCC</text>
              <text x="422" y="108" textAnchor="start" fill={pb2On ? '#FFA657' : '#C9D1D9'} fontSize="10" fontFamily="JetBrains Mono">7 PB2 VDD</text>
              <text x="422" y="144" textAnchor="start" fill={keyPressed ? '#79C0FF' : '#C9D1D9'} fontSize="10" fontFamily="JetBrains Mono">6 PB1 KEY</text>
              <text x="422" y="180" textAnchor="start" fill={ledRgb ? '#79C0FF' : '#C9D1D9'} fontSize="10" fontFamily="JetBrains Mono">5 PB0 DIN</text>

              {/* Left RST/GND captions */}
              <text x="142" y="72" textAnchor="end" fill="#6E7C8F" fontSize="10" fontFamily="JetBrains Mono">ISP</text>
              <text x="142" y="180" textAnchor="end" fill="#6E7C8F" fontSize="10" fontFamily="JetBrains Mono">GND</text>
            </svg>
          </div>

          {/* Physical KEY Button + Actions */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onMouseDown={handleButtonDown}
                onMouseUp={handleButtonUp}
                onMouseLeave={() => {
                  if (holdStartRef.current !== null) handleButtonUp();
                }}
                onTouchStart={(e) => {
                  e.preventDefault();
                  handleButtonDown();
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  handleButtonUp();
                }}
                className={`relative overflow-hidden px-5 py-2.5 text-sm font-medium rounded-md border transition-colors whitespace-nowrap select-none cursor-pointer ${
                  keyPressed
                    ? 'bg-[#1F6FEB] border-[#79C0FF] text-white'
                    : 'bg-[#2F81F7] hover:bg-[#1F6FEB] border-[#2F81F7] text-white'
                }`}
              >
                <span className="relative z-10">
                  Удерживать кнопку KEY (PB1)
                </span>
                {holdPct > 0 && (
                  <span
                    className="absolute inset-y-0 left-0 bg-white/25"
                    style={{ width: `${holdPct}%` }}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={triggerShortPress}
                className="px-4 py-2.5 text-xs font-medium text-[#E6EDF3] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                Короткое нажатие
              </button>

              <button
                type="button"
                onClick={triggerLongPress}
                className="px-4 py-2.5 text-xs font-medium text-[#E6EDF3] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                Удержание ({config.longPressMs} мс)
              </button>
            </div>

            {/* DATA line simulation controls */}
            <div className="pt-4 border-t border-[#222D3B] flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={simulateIntercom}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#7EE787] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                Приложить домофон (PB4)
              </button>

              <button
                type="button"
                onClick={simulateReadKey}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#FFA657] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <ScanLine className="w-3.5 h-3.5" />
                Считать ключ DS1990A
              </button>

              <button
                type="button"
                onClick={simulateWriteRw}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#D2A8FF] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Записать на RW1990
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[#8B98A9]">Тестовый ключ DS1990A для считывания:</span>
              <input
                type="text"
                value={sampleKeyHex}
                onChange={(e) => setSampleKeyHex(e.target.value)}
                className="font-mono text-xs tabular-nums bg-[#0B1016] border border-[#222D3B] rounded px-2.5 py-1 text-[#E6EDF3] w-56 focus:outline-none focus:border-[#2F81F7]"
              />
            </div>
          </div>
        </div>

        {/* Right column: Active key info & Event Log */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[#E6EDF3]">
              Активный буфер KEY_BUF (SRAM 0x60)
            </h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-[#8B98A9]">Режим (r_mode)</span>
                <span className="font-mono text-[#E6EDF3]">{MODE_LABELS[mode]}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#8B98A9]">Слот (r_slot)</span>
                <span className="font-mono tabular-nums text-[#E6EDF3]">
                  {mode === 'sleep' ? `EEPROM[0x3F] = ${lastEeSlot}` : `#${activeSlot + 1}`}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#8B98A9]">Ключ</span>
                <span className="text-[#E6EDF3] truncate max-w-[200px]">
                  {activeKeyObj ? activeKeyObj.label : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#8B98A9]">Данные (HEX)</span>
                <span className="font-mono text-xs tabular-nums text-[#79C0FF]">
                  {activeKeyObj
                    ? formatKeyBytes(activeKeyObj.bytes, activeKeyObj.protocol)
                    : '—'}
                </span>
              </div>
            </div>

            <div className="pt-3 border-t border-[#222D3B] grid grid-cols-4 sm:grid-cols-7 gap-1.5">
              {eepromSlots.map((slot, idx) => {
                const isSelected = mode !== 'univ' && activeSlot === idx && mode !== 'sleep';
                return (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => {
                      setMode('emu_ee');
                      setActiveSlot(idx);
                      setLastEeSlot(idx);
                      playBlinkSequence(slot.color, 1, 240, 80, 'ws2812');
                      addLog(`Выбран слот EEPROM #${idx + 1} «${slot.label}».`, 'neutral');
                    }}
                    className={`p-2 rounded border text-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#1C2633] border-[#2F81F7]'
                        : 'bg-[#0B1016] border-[#222D3B] hover:border-[#3E4C5E]'
                    }`}
                  >
                    <div
                      className="w-full h-1.5 rounded-sm mb-1.5"
                      style={{ backgroundColor: rgbToHex(slot.color) }}
                    />
                    <div className="font-mono text-[11px] tabular-nums text-[#E6EDF3]">
                      EE {idx + 1}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Signal Log */}
          <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-5 flex-1 flex flex-col">
            <h3 className="text-sm font-semibold text-[#E6EDF3] mb-3">
              Журнал событий симулятора
            </h3>
            <div className="space-y-2 overflow-y-auto max-h-[260px] pr-1 font-mono text-[11.5px] leading-relaxed">
              {logs.map((entry) => (
                <div
                  key={entry.id}
                  className="flex gap-2.5 border-b border-[#1D2733] pb-1.5 last:border-0"
                >
                  <span className="text-[#6E7C8F] tabular-nums shrink-0">{entry.time}</span>
                  <span
                    className={
                      entry.tone === 'ok'
                        ? 'text-[#7EE787]'
                        : entry.tone === 'warn'
                        ? 'text-[#F2CC60]'
                        : entry.tone === 'err'
                        ? 'text-[#F85149]'
                        : 'text-[#C9D1D9]'
                    }
                  >
                    {entry.text}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Logic Analyzer Waveform */}
      <div className="bg-[#131A23] border border-[#222D3B] rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#E6EDF3]">
            Осциллограмма шин (логический анализатор)
          </h3>
          <span className="text-xs font-mono text-[#8B98A9]">
            {waveKind === 'sleep' && 'Сон Power-Down: все линии в покое'}
            {waveKind === 'ws2812' && 'PB2=0 (140 мс) → PB2=1 → WS2812B 24-бит GRB @ 800 кГц (PB0) → Latch >50 мкс → PB2=1 (до сна)'}
            {waveKind === 'dallas' && 'PB4: Reset 480 мкс → Presence 120 мкс → Cmd 0x33 → ROM 8 байт LSB'}
            {waveKind === 'cyfral' && 'PB3 (180 Ом): старт 0001 + 32 бита PWM (40/85 и 80/45 мкс)'}
            {waveKind === 'metakom' && 'PB3 (180 Ом): пауза 125 мкс + синхро 0-1-0 + 32 бита MSB first'}
            {waveKind === 'rw1990' && 'PB4: 0xD1(0) Unlock → 0xD5 + ~ROM (10 мс/бит) → 0xD1(1) Lock → 0x33'}
          </span>
        </div>

        <div className="bg-[#0B1016] border border-[#222D3B] rounded-md p-3 overflow-x-auto">
          <LogicWaveform kind={waveKind} />
        </div>
      </div>
    </div>
  );
};

const LogicWaveform: React.FC<{ kind: WaveKind }> = ({ kind }) => {
  const pb2Path =
    kind === 'ws2812'
      ? 'M 90 36 L 115 36 L 115 16 L 610 16 L 610 36 L 690 36'
      : 'M 90 36 L 690 36';

  const pb0Path =
    kind === 'ws2812'
      ? 'M 90 76 L 145 76 L 145 56 L 160 56 L 160 76 L 175 76 L 175 56 L 183 56 L 183 76 L 205 76 L 205 56 L 220 56 L 220 76 L 235 76 L 235 56 L 243 56 L 243 76 L 265 76 L 265 56 L 280 56 L 280 76 L 295 76 L 295 56 L 310 56 L 310 76 L 325 76 L 325 56 L 333 56 L 333 76 L 355 76 L 355 56 L 370 56 L 370 76 L 385 76 L 385 56 L 393 56 L 393 76 L 415 76 L 415 56 L 430 56 L 430 76 L 445 76 L 445 56 L 460 56 L 460 76 L 475 76 L 475 56 L 483 56 L 483 76 L 505 76 L 505 56 L 520 56 L 520 76 L 690 76'
      : 'M 90 76 L 690 76';

  const pb3Path =
    kind === 'cyfral'
      ? 'M 90 98 L 130 98 L 130 116 L 146 116 L 146 98 L 174 98 L 174 116 L 190 116 L 190 98 L 218 98 L 218 116 L 250 116 L 250 98 L 266 98 L 266 116 L 298 116 L 298 98 L 314 98 L 314 116 L 330 116 L 330 98 L 358 98 L 358 116 L 390 116 L 390 98 L 406 98 L 406 116 L 422 116 L 422 98 L 450 98 L 450 116 L 482 116 L 482 98 L 498 98 L 498 116 L 530 116 L 530 98 L 690 98'
      : kind === 'metakom'
      ? 'M 90 98 L 120 98 L 120 116 L 195 116 L 195 98 L 220 98 L 220 116 L 252 116 L 252 98 L 268 98 L 268 116 L 284 116 L 284 98 L 312 98 L 312 116 L 344 116 L 344 98 L 360 98 L 360 116 L 376 116 L 376 98 L 404 98 L 404 116 L 420 116 L 420 98 L 448 98 L 448 116 L 480 116 L 480 98 L 496 98 L 496 116 L 512 116 L 512 98 L 690 98'
      : 'M 90 98 L 690 98';

  const pb4Path =
    kind === 'dallas'
      ? 'M 90 138 L 115 138 L 115 156 L 210 156 L 210 138 L 225 138 L 225 156 L 260 156 L 260 138 L 295 138 L 295 156 L 318 156 L 318 138 L 332 138 L 332 156 L 340 156 L 340 138 L 362 138 L 362 156 L 385 156 L 385 138 L 400 138 L 400 156 L 408 156 L 408 138 L 435 138 L 435 156 L 458 156 L 458 138 L 474 138 L 474 156 L 496 156 L 496 138 L 512 138 L 512 156 L 520 156 L 520 138 L 555 138 L 555 156 L 578 156 L 578 138 L 690 138'
      : kind === 'rw1990'
      ? 'M 90 138 L 110 138 L 110 156 L 160 156 L 160 138 L 175 138 L 175 156 L 195 156 L 195 138 L 245 138 L 245 156 L 295 156 L 295 138 L 315 138 L 315 156 L 345 156 L 345 138 L 360 138 L 360 156 L 390 156 L 390 138 L 415 138 L 415 156 L 445 156 L 445 138 L 485 138 L 485 156 L 520 156 L 520 138 L 540 138 L 540 156 L 560 156 L 560 138 L 690 138'
      : 'M 90 138 L 690 138';

  return (
    <svg viewBox="0 0 700 172" className="w-full h-auto min-w-[540px]">
      {[40, 80, 120].map((y) => (
        <line key={y} x1="90" y1={y} x2="690" y2={y} stroke="#1D2733" strokeWidth="1" strokeDasharray="3 4" />
      ))}

      <text x="6" y="30" fill="#FFA657" fontSize="11" fontFamily="JetBrains Mono">PB2 VDD</text>
      <path d={pb2Path} fill="none" stroke="#FFA657" strokeWidth="2" />

      <text x="6" y="70" fill="#79C0FF" fontSize="11" fontFamily="JetBrains Mono">PB0 DIN</text>
      <path d={pb0Path} fill="none" stroke="#79C0FF" strokeWidth="2" />

      <text x="6" y="110" fill="#F2CC60" fontSize="11" fontFamily="JetBrains Mono">PB3 180Ω</text>
      <path d={pb3Path} fill="none" stroke="#F2CC60" strokeWidth="2" />

      <text x="6" y="150" fill="#7EE787" fontSize="11" fontFamily="JetBrains Mono">PB4 DATA</text>
      <path d={pb4Path} fill="none" stroke="#7EE787" strokeWidth="2" />
    </svg>
  );
};
