import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { GeneratedFirmware } from '../firmware/asmGenerator';
import { downloadTextFile } from '../firmware/types';

interface SchematicViewProps {
  firmware: GeneratedFirmware;
}

const PINOUT_ROWS = [
  {
    pin: 'PB0 (pin 5)',
    signal: 'DIN',
    role: 'Данные WS2812B (через 330 Ом)',
    sleep: 'OUT, 0 (без утечки)',
    active: 'OUT, 800 кГц (GRB)',
  },
  {
    pin: 'PB1 (pin 6)',
    signal: 'KEY',
    role: 'Кнопка выбора/пробуждения (на GND)',
    sleep: 'IN + Pull-Up (PCINT1)',
    active: 'IN + Pull-Up (акт. 0)',
  },
  {
    pin: 'PB2 (pin 7)',
    signal: 'VDD_LED',
    role: 'Питание WS2812B + конд. 100 нФ',
    sleep: 'OUT, 0 (обесточен)',
    active: 'OUT, 1 (во время показа)',
  },
  {
    pin: 'PB3 (pin 2)',
    signal: 'CYF_SINK',
    role: 'Подтяжка Cyfral/Metakom (~180 Ом)',
    sleep: 'IN Hi-Z',
    active: 'OUT(0) импульс / Hi-Z',
  },
  {
    pin: 'PB4 (pin 3)',
    signal: 'DATA',
    role: '1-Wire / Dallas / RW1990 (PCINT4)',
    sleep: 'IN Hi-Z (PCINT4)',
    active: 'Open-drain OUT(0) / IN',
  },
  {
    pin: 'PB5 (pin 1)',
    signal: 'RESET',
    role: 'ISP-программирование (не отключать!)',
    sleep: 'Внутр. Pull-Up',
    active: 'Внутр. Pull-Up',
  },
];

const WS_TIMING_ROWS = [
  { sym: 'T0H', spec: '250–500 нс', cycles: '3 такта', actual: '312.5 нс', note: 'В допуске (WS2812B / V5)' },
  { sym: 'T0L', spec: '700–1000 нс', cycles: '9 тактов', actual: '937.5 нс', note: 'В допуске' },
  { sym: 'T1H', spec: '580–1000 нс', cycles: '7 тактов', actual: '729.2 нс', note: 'По центру допуска' },
  { sym: 'T1L', spec: '200–580 нс', cycles: '5 тактов', actual: '520.8 нс', note: 'В допуске' },
  { sym: 'Период бита', spec: '≈ 1.25 мкс', cycles: '12 тактов', actual: '1.250 мкс', note: '800.0 кГц точно' },
];

const BUILD_COMMANDS = `# 1. Компиляция в Intel HEX с помощью avra
avra -I . attiny13_key_emu.asm

# 2. Запись Fuse-битов (внутренний RC 9.6 МГц, CKDIV8 снят!)
# LFUSE = 0x7A | HFUSE = 0xFF (или 0xFB с BOD 2.7 В)
avrdude -c usbasp -p t13 -U lfuse:w:0x7a:m -U hfuse:w:0xff:m

# 3. Прошивка Flash
avrdude -c usbasp -p t13 -U flash:w:attiny13_key_emu.hex:i

# 4. Запись начальной таблицы ключей в EEPROM
avrdude -c usbasp -p t13 -U eeprom:w:eeprom.hex:i`;

export const SchematicView: React.FC<SchematicViewProps> = ({ firmware }) => {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(BUILD_COMMANDS);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    }
  };

  return (
    <div className="space-y-8">
      {/* Electronic Schematic SVG */}
      <section className="bg-[#131A23] border border-[#222D3B] rounded-lg p-6 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-[#E6EDF3]">
            Принципиальная схема подключения
          </h2>
          <p className="mt-1 text-sm text-[#8B98A9]">
            Питание 3.3–5 В (оптимально 4.5–5 В для стабильной записи RW1990 и яркости WS2812B). Резистор R1 = 180 Ом формирует токовую модуляцию для Cyfral и Metakom без короткого замыкания линии домофона.
          </p>
        </div>

        <div className="bg-[#0B1016] border border-[#222D3B] rounded-lg p-4 overflow-x-auto">
          <svg viewBox="0 0 860 320" className="w-full h-auto min-w-[680px]">
            {/* Battery / VCC rail */}
            <line x1="120" y1="36" x2="740" y2="36" stroke="#F85149" strokeWidth="2" />
            <text x="120" y="26" fill="#F85149" fontSize="11" fontFamily="JetBrains Mono">+VCC (3.7–5.0 В)</text>

            {/* GND rail */}
            <line x1="120" y1="286" x2="740" y2="286" stroke="#6E7C8F" strokeWidth="2" />
            <text x="120" y="304" fill="#8B98A9" fontSize="11" fontFamily="JetBrains Mono">GND (общий)</text>

            {/* C1 decoupling next to ATtiny13 */}
            <line x1="290" y1="36" x2="290" y2="146" stroke="#F85149" strokeWidth="1.5" />
            <line x1="278" y1="146" x2="302" y2="146" stroke="#C9D1D9" strokeWidth="2" />
            <line x1="278" y1="154" x2="302" y2="154" stroke="#C9D1D9" strokeWidth="2" />
            <line x1="290" y1="154" x2="290" y2="286" stroke="#6E7C8F" strokeWidth="1.5" />
            <text x="272" y="140" textAnchor="end" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">C1 100 нФ</text>

            {/* ATtiny13A Chip */}
            <rect x="340" y="88" width="180" height="148" rx="6" fill="#161D26" stroke="#4D5A6B" strokeWidth="2" />
            <text x="430" y="156" textAnchor="middle" fill="#E6EDF3" fontSize="15" fontWeight="600" fontFamily="JetBrains Mono">ATtiny13A</text>
            <text x="430" y="176" textAnchor="middle" fill="#8B98A9" fontSize="10.5" fontFamily="JetBrains Mono">9.6 МГц RC</text>

            {/* Pin labels inside */}
            <text x="350" y="116" fill="#C9D1D9" fontSize="10" fontFamily="JetBrains Mono">1 PB5/RST</text>
            <text x="350" y="148" fill="#F2CC60" fontSize="10" fontFamily="JetBrains Mono">2 PB3/CYF</text>
            <text x="350" y="180" fill="#7EE787" fontSize="10" fontFamily="JetBrains Mono">3 PB4/DATA</text>
            <text x="350" y="212" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">4 GND</text>

            <text x="510" y="116" textAnchor="end" fill="#F85149" fontSize="10" fontFamily="JetBrains Mono">8 VCC</text>
            <text x="510" y="148" textAnchor="end" fill="#FFA657" fontSize="10" fontFamily="JetBrains Mono">7 PB2/VDD</text>
            <text x="510" y="180" textAnchor="end" fill="#79C0FF" fontSize="10" fontFamily="JetBrains Mono">6 PB1/KEY</text>
            <text x="510" y="212" textAnchor="end" fill="#79C0FF" fontSize="10" fontFamily="JetBrains Mono">5 PB0/DIN</text>

            {/* VCC & GND connections to MCU */}
            <polyline points="520,112 548,112 548,36" fill="none" stroke="#F85149" strokeWidth="1.8" />
            <circle cx="548" cy="36" r="3" fill="#F85149" />
            <polyline points="340,208 318,208 318,286" fill="none" stroke="#6E7C8F" strokeWidth="1.8" />
            <circle cx="318" cy="286" r="3" fill="#6E7C8F" />

            {/* PB5 RST ISP label */}
            <line x1="250" y1="112" x2="340" y2="112" stroke="#4D5A6B" strokeWidth="1.5" strokeDasharray="4 3" />
            <text x="244" y="116" textAnchor="end" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">к ISP RST</text>

            {/* PB3 -> R1 180 Ohm -> join PB4 */}
            <line x1="230" y1="144" x2="340" y2="144" stroke="#F2CC60" strokeWidth="2" />
            <rect x="174" y="134" width="56" height="20" rx="2" fill="#1C2633" stroke="#F2CC60" strokeWidth="1.6" />
            <text x="202" y="148" textAnchor="middle" fill="#F2CC60" fontSize="10" fontFamily="JetBrains Mono">R1 180Ω</text>
            <polyline points="174,144 150,144 150,176" fill="none" stroke="#F2CC60" strokeWidth="2" />

            {/* PB4 -> iButton Probe + TVS 5.1V */}
            <line x1="92" y1="176" x2="340" y2="176" stroke="#7EE787" strokeWidth="2" />
            <circle cx="150" cy="176" r="3.5" fill="#7EE787" />
            {/* Zener / TVS symbol */}
            <line x1="126" y1="176" x2="126" y2="218" stroke="#8B98A9" strokeWidth="1.5" />
            <polygon points="118,234 134,234 126,218" fill="none" stroke="#8B98A9" strokeWidth="1.5" />
            <polyline points="116,218 136,218 136,214" fill="none" stroke="#8B98A9" strokeWidth="1.5" />
            <line x1="126" y1="234" x2="126" y2="286" stroke="#6E7C8F" strokeWidth="1.5" />
            <text x="114" y="230" textAnchor="end" fill="#8B98A9" fontSize="9.5" fontFamily="JetBrains Mono">D1 5.1В</text>
            {/* iButton pad */}
            <circle cx="76" cy="176" r="16" fill="#131A23" stroke="#7EE787" strokeWidth="2" />
            <circle cx="76" cy="176" r="5" fill="#7EE787" />
            <text x="76" y="208" textAnchor="middle" fill="#7EE787" fontSize="10" fontFamily="JetBrains Mono">DATA</text>
            <text x="76" y="221" textAnchor="middle" fill="#8B98A9" fontSize="9.5" fontFamily="JetBrains Mono">(TM/RW1990)</text>

            {/* PB1 KEY Button to GND */}
            <polyline points="520,176 588,176 588,214" fill="none" stroke="#79C0FF" strokeWidth="2" />
            <line x1="588" y1="214" x2="588" y2="222" stroke="#79C0FF" strokeWidth="2" />
            <line x1="588" y1="222" x2="574" y2="246" stroke="#79C0FF" strokeWidth="2" />
            <circle cx="588" cy="248" r="3" fill="#6E7C8F" />
            <line x1="588" y1="248" x2="588" y2="286" stroke="#6E7C8F" strokeWidth="1.8" />
            <text x="564" y="238" textAnchor="end" fill="#79C0FF" fontSize="10" fontFamily="JetBrains Mono">S1 KEY</text>

            {/* PB2 -> WS2812B VDD + C2 */}
            <line x1="520" y1="144" x2="668" y2="144" stroke="#FFA657" strokeWidth="2" />
            <line x1="636" y1="144" x2="636" y2="180" stroke="#FFA657" strokeWidth="1.5" />
            <line x1="624" y1="180" x2="648" y2="180" stroke="#C9D1D9" strokeWidth="2" />
            <line x1="624" y1="188" x2="648" y2="188" stroke="#C9D1D9" strokeWidth="2" />
            <line x1="636" y1="188" x2="636" y2="286" stroke="#6E7C8F" strokeWidth="1.5" />
            <text x="646" y="176" fill="#8B98A9" fontSize="9.5" fontFamily="JetBrains Mono">C2 100 нФ</text>

            {/* PB0 -> R2 330 Ohm -> WS2812B DIN */}
            <line x1="520" y1="208" x2="554" y2="208" stroke="#79C0FF" strokeWidth="2" />
            <rect x="554" y="198" width="52" height="20" rx="2" fill="#1C2633" stroke="#79C0FF" strokeWidth="1.6" />
            <text x="580" y="212" textAnchor="middle" fill="#79C0FF" fontSize="9.5" fontFamily="JetBrains Mono">R2 330Ω</text>
            <polyline points="606,208 618,208 618,162 668,162" fill="none" stroke="#79C0FF" strokeWidth="2" />

            {/* WS2812B Block */}
            <rect x="668" y="120" width="120" height="84" rx="6" fill="#161D26" stroke="#4D5A6B" strokeWidth="2" />
            <text x="728" y="156" textAnchor="middle" fill="#E6EDF3" fontSize="13" fontWeight="600" fontFamily="JetBrains Mono">WS2812B</text>
            <text x="728" y="174" textAnchor="middle" fill="#8B98A9" fontSize="10" fontFamily="JetBrains Mono">RGB LED</text>
            <text x="676" y="148" fill="#FFA657" fontSize="9.5" fontFamily="JetBrains Mono">VDD</text>
            <text x="676" y="166" fill="#79C0FF" fontSize="9.5" fontFamily="JetBrains Mono">DIN</text>
            <text x="676" y="192" fill="#8B98A9" fontSize="9.5" fontFamily="JetBrains Mono">VSS</text>
            <polyline points="668,188 656,188 656,286" fill="none" stroke="#6E7C8F" strokeWidth="1.8" />
          </svg>
        </div>

        <p className="text-xs text-[#8B98A9]">
          Важно: перед сном прошивка переводит PB0 (DIN) в 0 одновременно с PB2 (VDD=0), чтобы предотвратить паразитную подпитку WS2812B через внутренний защитный диод входа DIN.
        </p>
      </section>

      {/* Pinout & WS2812 Timing Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-[#131A23] border border-[#222D3B] rounded-lg overflow-x-auto">
          <div className="px-5 py-4 border-b border-[#222D3B]">
            <h3 className="text-base font-semibold text-[#E6EDF3]">
              Распиновка и режимы портов DDRB / PORTB
            </h3>
          </div>
          <table className="w-full text-sm border-collapse min-w-[540px]">
            <thead>
              <tr className="border-b border-[#222D3B] text-left text-xs text-[#8B98A9]">
                <th className="py-2.5 px-4 font-medium">Вывод</th>
                <th className="py-2.5 px-3 font-medium">Сигнал</th>
                <th className="py-2.5 px-3 font-medium">В сне</th>
                <th className="py-2.5 px-4 font-medium">В работе</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222D3B] text-xs">
              {PINOUT_ROWS.map((row) => (
                <tr key={row.pin} className="hover:bg-[#19222E]/60">
                  <td className="py-2.5 px-4 font-mono text-[#E6EDF3] whitespace-nowrap">
                    {row.pin}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-mono text-[#79C0FF]">{row.signal}</div>
                    <div className="text-[#8B98A9] mt-0.5">{row.role}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[#8B98A9]">{row.sleep}</td>
                  <td className="py-2.5 px-4 font-mono text-[#C9D1D9]">{row.active}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="lg:col-span-5 bg-[#131A23] border border-[#222D3B] rounded-lg overflow-x-auto">
          <div className="px-5 py-4 border-b border-[#222D3B]">
            <h3 className="text-base font-semibold text-[#E6EDF3]">
              Тайминги WS2812B @ 9.6 МГц
            </h3>
          </div>
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#222D3B] text-left text-[#8B98A9]">
                <th className="py-2.5 px-4 font-medium">Параметр</th>
                <th className="py-2.5 px-2 font-medium">Такты</th>
                <th className="py-2.5 px-2 font-medium">Факт</th>
                <th className="py-2.5 px-4 font-medium">Даташит</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222D3B] font-mono tabular-nums">
              {WS_TIMING_ROWS.map((row) => (
                <tr key={row.sym} className="hover:bg-[#19222E]/60">
                  <td className="py-2.5 px-4 text-[#E6EDF3]">{row.sym}</td>
                  <td className="py-2.5 px-2 text-[#FFA657]">{row.cycles}</td>
                  <td className="py-2.5 px-2 text-[#7EE787]">{row.actual}</td>
                  <td className="py-2.5 px-4 text-[#8B98A9]">{row.spec}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-5 py-3 border-t border-[#222D3B] text-xs text-[#8B98A9]">
            1 такт AVR при 9.6 МГц равен <span className="font-mono text-[#E6EDF3]">104.17 нс</span>. Драйвер использует однотактовую команду <span className="font-mono text-[#79C0FF]">out PORTB, r18/r19</span> с отключёнными прерываниями. Для строгих клонов WS2812B-V5 (T1L ≤ 420 нс) сдвиньте <span className="font-mono text-[#79C0FF]">out r19</span> в <span className="font-mono text-[#E6EDF3]">ws_one</span> на 1 <span className="font-mono text-[#E6EDF3]">nop</span> ниже (T1H=8 / T1L=4 такта).
          </div>
        </section>
      </div>

      {/* Flashing & Fuse Bits */}
      <section className="bg-[#131A23] border border-[#222D3B] rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#222D3B]">
          <div>
            <h3 className="text-base font-semibold text-[#E6EDF3]">
              Сборка, Fuse-биты и прошивка (avra + avrdude)
            </h3>
            <p className="text-xs text-[#8B98A9] mt-0.5">
              Обязательно снимите делитель CKDIV8 (LFUSE = {firmware.lfuse}), иначе частота будет 1.2 МГц и протоколы WS2812B/1-Wire не заработают.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCmd}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E6EDF3] bg-[#1C2633] hover:bg-[#253244] border border-[#2E3C50] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedCmd ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#3FB950]" />
                  Скопировано
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Копировать команды
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => downloadTextFile('Makefile', firmware.makefile)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2F81F7] hover:bg-[#1F6FEB] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Скачать Makefile
            </button>
          </div>
        </div>
        <pre className="p-5 bg-[#0B1016] font-mono text-xs leading-relaxed text-[#E6EDF3] overflow-x-auto">
          {BUILD_COMMANDS}
        </pre>
      </section>
    </div>
  );
};
