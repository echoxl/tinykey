import {
  FirmwareConfig,
  KeySlot,
  PROTOCOL_BYTE,
  formatHexByte,
} from './types';

export interface AsmSectionMeta {
  id: string;
  label: string;
  marker: string;
  flashBytes: number;
}

export interface GeneratedFirmware {
  code: string;
  makefile: string;
  sections: AsmSectionMeta[];
  flashUsed: number;
  flashTotal: number;
  flashWords: number;
  sramUsed: number;
  sramTotal: number;
  eepromUsed: number;
  eepromTotal: number;
  lfuse: string;
  hfuse: string;
}

/** Pack byte array into even-length `.db` lines so avra never inserts hidden padding bytes. */
function formatPackedDbLines(bytes: number[], bytesPerLine = 12, indent = '    '): string[] {
  const padded = [...bytes];
  if (padded.length % 2 === 1) padded.push(0x00);
  const lines: string[] = [];
  for (let i = 0; i < padded.length; i += bytesPerLine) {
    const chunk = padded.slice(i, i + bytesPerLine);
    lines.push(`${indent}.db ${chunk.map((b) => `0x${formatHexByte(b)}`).join(', ')}`);
  }
  return lines;
}

/** Compress 24-bit GRB into 1 byte: 0b00_GG_RR_BB (each channel 0..3). */
function packColor6Bit([r, g, b]: [number, number, number]): number {
  const q = (v: number) => Math.max(0, Math.min(3, Math.round((v / 255) * 3)));
  return (q(g) << 4) | (q(r) << 2) | q(b);
}

/**
 * Exact ATtiny13 (AVR25) Flash word counter matching avra pass-1 address calculation.
 * Every ATtiny13 instruction is 1 word (2 bytes) except lds/sts (2 words / 4 bytes).
 */
export function measureAsmFlash(code: string): {
  totalWords: number;
  sectionWords: Record<string, number>;
  duplicateLabels: string[];
} {
  const lines = code.split('\n');
  let inCode = true;
  let sec = 'header';
  const sectionWords: Record<string, number> = {};
  const seenLabels = new Map<string, number>();
  const duplicateLabels: string[] = [];
  let pc = 0;
  let maxPc = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const cm = raw.match(/; \[SEC:([^\]]+)\]/);
    if (cm) sec = cm[1].toLowerCase();
    const cleaned = raw.split(';')[0].trim();
    if (!cleaned) continue;

    if (cleaned === '.eseg' || cleaned === '.dseg') {
      inCode = false;
      continue;
    }
    if (cleaned === '.cseg') {
      inCode = true;
      continue;
    }
    if (!inCode) continue;

    if (cleaned.startsWith('.org')) {
      const m = cleaned.match(/\.org\s+(0x[0-9a-fA-F]+|\d+)/);
      if (m) {
        pc = m[1].startsWith('0x') ? parseInt(m[1], 16) : parseInt(m[1], 10);
      }
      continue;
    }
    if (
      cleaned.startsWith('.include') ||
      cleaned.startsWith('.equ') ||
      cleaned.startsWith('.def')
    ) {
      continue;
    }

    let rest = cleaned;
    const lm = cleaned.match(/^([A-Za-z_][A-Za-z0-9_]*):/);
    if (lm) {
      const key = lm[1].toLowerCase();
      if (seenLabels.has(key)) {
        duplicateLabels.push(`${lm[1]} (lines ${seenLabels.get(key)} & ${idx + 1})`);
      } else {
        seenLabels.set(key, idx + 1);
      }
      rest = cleaned.slice(lm[0].length).trim();
      if (!rest) continue;
    }

    let w = 0;
    if (rest.startsWith('.db')) {
      const items = rest
        .slice(3)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      w = Math.ceil(items.length / 2);
    } else {
      const mnem = rest.split(/\s+/)[0].toLowerCase();
      w = mnem === 'lds' || mnem === 'sts' || mnem === 'call' || mnem === 'jmp' ? 2 : 1;
    }

    sectionWords[sec] = (sectionWords[sec] ?? 0) + w;
    pc += w;
    if (pc > maxPc) maxPc = pc;
  }

  return { totalWords: maxPc, sectionWords, duplicateLabels };
}

export function generateFirmware(
  eepromSlots: KeySlot[],
  universalKeys: KeySlot[],
  config: FirmwareConfig
): GeneratedFirmware {
  const longPressTicks = Math.max(15, Math.min(250, Math.round(config.longPressMs / 10)));
  const sleepTimeoutMs = Math.max(8000, Math.min(60000, Math.round(config.autoSleepSec * 1000)));
  const sleepTicks = Math.max(20, Math.min(255, Math.round(sleepTimeoutMs / 272)));
  const rwDelay = Math.max(5, Math.min(20, Math.round(config.rw1990DelayMs)));
  const includePwm = config.includeCyfral || config.includeMetakom;
  // Brightness multiplier -> 2-bit channel (0..3) scaled to WS2812B intensity (max 3*brightMul <= 255)
  const brightMul = Math.max(8, Math.min(80, Math.round((config.brightness / 100) * 64)));
  const step1SubHex = `0x${formatHexByte((256 - brightMul) & 0xff)}`;
  const step2SubHex = `0x${formatHexByte((256 - brightMul * 2) & 0xff)}`;

  // Pack 10 unique colors into 10 bytes (5 words!) using 2-bit-per-channel 0b00_GG_RR_BB
  // COL_OK reuses slot 1 (green); COL_UNIV reuses COL_ERR (red)
  const colorBytes: number[] = [];
  for (let i = 0; i < 7; i++) {
    const slot = eepromSlots[i];
    colorBytes.push(packColor6Bit(slot ? slot.color : [0x20, 0x80, 0xff]));
  }
  colorBytes.push(
    packColor6Bit([0xff, 0x55, 0x00]), // 7: Read (Orange)
    packColor6Bit([0xff, 0x00, 0x90]), // 8: Write RW1990 (Magenta)
    packColor6Bit([0xff, 0x10, 0x10])  // 9: Error / Universal (Red)
  );
  const colorTableLines = formatPackedDbLines(colorBytes, 10);

  // Pack universal keys (9 bytes each: type + 8 bytes) with ZERO padding gaps
  const univBytesArr: number[] = [];
  const univComments: string[] = [];
  universalKeys.forEach((k, idx) => {
    univBytesArr.push(PROTOCOL_BYTE[k.protocol]);
    for (let j = 0; j < 8; j++) univBytesArr.push((k.bytes[j] ?? 0x00) & 0xff);
    univComments.push(`; [${idx}] ${k.label} (0x${formatHexByte(PROTOCOL_BYTE[k.protocol])})`);
  });
  const univTableLines = formatPackedDbLines(univBytesArr, 18);

  // EEPROM .eseg: 7 slots × 9 bytes = 63 bytes (0x00..0x3E) + 0x3F last_slot = 64/64 bytes
  const eepromTableLines = eepromSlots.slice(0, 7).map((slot, idx) => {
    const tByte = slot.protocol === 'empty' ? 0x00 : PROTOCOL_BYTE[slot.protocol];
    const data8 =
      slot.protocol === 'empty'
        ? [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
        : [...slot.bytes.slice(0, 8)];
    while (data8.length < 8) data8.push(0x00);
    return `    .db 0x${formatHexByte(tByte)}, ${data8
      .map((b) => `0x${formatHexByte(b)}`)
      .join(', ')} ; Слот ${idx + 1} (0x${formatHexByte(idx * 9)})`;
  });

  const pwmBlock = includePwm
    ? `
; [SEC:CYFRAL]
; Cyfral (TYPE=2) + Metakom (TYPE=3) через PB3 (~180 Ом -> GND)
EMU_CM:
    ${
      config.includeCyfral && config.includeMetakom
        ? `sbrc    r_key_type, 0
    rjmp    mk_st
    ldi     r16, 0x10               ; Cyfral старт 0-0-0-1
    ldi     r17, 4
    rcall   cm_bits
    rjmp    cm_body
mk_st:
    ldi     r22, 125                ; Metakom пауза + 0-1-0 (инверт. 0xA0)
    rcall   DELAY_US
    ldi     r16, 0xA0
    ldi     r17, 3
    rcall   cm_bits`
        : config.includeCyfral
        ? `ldi     r16, 0x10
    ldi     r17, 4
    rcall   cm_bits`
        : `ldi     r22, 125
    rcall   DELAY_US
    ldi     r16, 0xA0
    ldi     r17, 3
    rcall   cm_bits`
    }
cm_body:
    rcall   buf_prep
    ldi     r20, 4
cm_blp:
    ld      r16, X+
    ${config.includeMetakom && config.includeCyfral ? 'sbrc    r_key_type, 0\n    com     r16' : config.includeMetakom ? 'com     r16' : ''}
    ldi     r17, 8
    rcall   cm_bits
    dec     r20
    brne    cm_blp
    ret
cm_bits:
    lsl     r16
    ldi     r22, 40
    brcc    cm_lo
    ldi     r22, 80
cm_lo:
    sbi     DDRB, PIN_CYF
    rcall   DELAY_US
    cbi     DDRB, PIN_CYF
    ldi     r22, 85
    brcc    cm_hi
    ldi     r22, 45
cm_hi:
    rcall   DELAY_US
    dec     r17
    brne    cm_bits
    ret
`
    : `\n; [SEC:CYFRAL] отключено\n`;

  const rw1990Block = config.includeRw1990
    ? `
; [SEC:RW1990]
; RW1990: 0xD1(0) -> 0xD5 + ~ROM (${rwDelay} мс/бит) -> 0xD1(1) -> verify 0x33
RW1990_WRITE:
    clt
    rcall   rw_d1
    ldi     r16, 0xD5
    rcall   rw_rc
    brcs    rw_err
    rcall   buf_prep
rw_blp:
    ld      r16, X+
    com     r16
    ldi     r17, 8
rw_bt:
    ror     r16
    rcall   rw_wb
    dec     r17
    brne    rw_bt
    dec     r20
    brne    rw_blp
    set
    rcall   rw_d1
    ldi     r16, 0x33
    rcall   rw_rc
    brcs    rw_err
    rcall   buf_prep
rw_vlp:
    rcall   OW_READ_BYTE
    ld      r17, X+
    cp      r16, r17
    brne    rw_err
    dec     r20
    brne    rw_vlp
    clc
    ret
rw_err:
    rjmp    ow_err
rw_d1:
    ldi     r16, 0xD1
    rcall   rw_rc
    brcs    rw_err
    clc
    brtc    rw_wb
    sec
rw_wb:
    rcall   OW_WRITE_BIT
    ldi     r23, RW_PROG_MS
    rjmp    DELAY_MS
rw_rc:
    push    r16
    rcall   OW_RESET
    pop     r16
    brcs    rw_err
    rjmp    OW_WRITE_BYTE
`
    : `\n; [SEC:RW1990] отключено\n`;

  const buildCode = (flashBytesPlaceholder: string, flashWordsPlaceholder: string) => `; [SEC:HEADER]
; ============================================================================
; ATtiny13A — Эмулятор-дубликатор Dallas DS1990A / Cyfral / Metakom / RW1990
; Такт: 9.6 МГц RC (CKDIV8 снят!) | Fuses: LFUSE=0x7A, HFUSE=0xFF (BOD: 0xFB)
; PB0=DIN WS2812B | PB1=KEY (Pull-Up) | PB2=VDD LED | PB3=180 Ом | PB4=DATA
; Бюджет ATtiny13: Flash ${flashWordsPlaceholder}/512 слов (${flashBytesPlaceholder}/1024 Б) | EEPROM 64/64 Б
; ============================================================================
.include "tn13def.inc"

.equ PIN_DIN        = 0
.equ PIN_KEY        = 1
.equ PIN_VDD_LED    = 2
.equ PIN_CYF        = 3
.equ PIN_DATA       = 4
.equ EE_EERE        = 0
.equ EE_EEPE        = 1
.equ EE_EEMPE       = 2
.equ TYPE_DALLAS    = 0x01
.equ TYPE_CYFRAL    = 0x02
.equ TYPE_METAKOM   = 0x03
.equ MODE_EMU_EE    = 1
.equ MODE_UNIV      = 2
.equ MODE_READ      = 3
.equ MODE_WRITE_RW  = 4
.equ EE_SLOTS       = 7             ; 7 × 9 = 63 Б (0x00..0x3E)
.equ UNIV_COUNT     = ${universalKeys.length}
.equ EE_LAST_SLOT   = 0x3F          ; Последняя ячейка (0..6)
.equ LONG_PRESS_10  = ${longPressTicks}           ; ${config.longPressMs} мс / 10
.equ SLEEP_TICKS    = ${sleepTicks}            ; ~${config.autoSleepSec} с (шаг ~272 мс)
.equ RW_PROG_MS     = ${rwDelay}
.equ LED_STEP       = ${brightMul}            ; Яркость шага 2-битного цвета (${config.brightness}%)
.equ COL_READ       = 7
.equ COL_WRITE      = 8
.equ COL_OK         = 1
.equ COL_ERR        = 9
.equ COL_UNIV       = 9

.def r_mode         = r24
.def r_slot         = r25
.def r_key_type     = r15
.def r_ee_dirty     = r14
.def r_idle_sub     = r13
.def r_idle_lo      = r2
.def r_led_col      = r4
.def r_led_cnt      = r5

.dseg
.org 0x60
KEY_BUF:            .byte 8

.cseg
.org 0x0000
    rjmp    RESET
    reti                            ; 0x0001: INT0
    reti                            ; 0x0002: PCINT0 (wake)

; [SEC:INIT]
RESET:
    ldi     r16, RAMEND
    out     SPL, r16
    clr     XH                      ; ATtiny13 SRAM 0x60..0x9F (XH всегда 0)
    ldi     r16, (1<<ACD)
    out     ACSR, r16
    ldi     r16, (1<<PCINT1)|(1<<PCINT4)
    out     PCMSK, r16
    ldi     r16, (1<<PCIE)
    out     GIMSK, r16
    ldi     r16, (1<<PIN_DIN)|(1<<PIN_VDD_LED)
    out     DDRB, r16
    clr     r_ee_dirty
    rcall   go_emu_ee               ; Тест при включении: мигнуть сохранённым слотом
ENTER_SLEEP:
    tst     r_ee_dirty
    breq    sleep_off
    rcall   save_last
    clr     r_ee_dirty
sleep_off:
    ldi     r16, (1<<PIN_KEY)
    out     PORTB, r16
    ldi     r16, (1<<PCIF)
    out     GIFR, r16
    ldi     r16, (1<<SE)|(1<<SM1)
    out     MCUCR, r16
    sei
    sleep
    cli
    rcall   RESET_IDLE
    sbis    PINB, PIN_KEY
    rjmp    wake_key
    rcall   go_emu_ee               ; Пробуждение от домофона (PB4)
    rjmp    MAIN_LOOP
wake_key:
    rcall   MEASURE_KEY
    cpi     r16, 2
    breq    start_univ
    rcall   go_emu_ee
    rjmp    MAIN_LOOP
start_univ:
    ldi     r_mode, MODE_UNIV
    clr     r_slot
    rcall   LOAD_UNIV_SLOT
    rcall   LED_SHOW_UNIV

; [SEC:BUTTON]
MAIN_LOOP:
    sbic    PINB, PIN_KEY
    rjmp    main_work
    rcall   MEASURE_KEY
    tst     r16
    breq    main_work
    rcall   RESET_IDLE
    cpi     r16, 2
    breq    ml_long
    rcall   on_short
    rjmp    main_work
ml_long:
    cpi     r_mode, MODE_EMU_EE
    brne    ml_to_ee
    rcall   to_read
    rjmp    main_work
ml_to_ee:
    rcall   go_emu_ee
main_work:
    cpi     r_mode, MODE_READ
    breq    do_read
    cpi     r_mode, MODE_WRITE_RW
    breq    do_write
    mov     r16, r_key_type
    cpi     r16, TYPE_DALLAS
    breq    mw_dal
    ${
      config.includeCyfral && config.includeMetakom
        ? 'subi    r16, TYPE_CYFRAL\n    cpi     r16, 2\n    brlo    mw_cm'
        : config.includeCyfral
        ? 'cpi     r16, TYPE_CYFRAL\n    breq    mw_cm'
        : config.includeMetakom
        ? 'cpi     r16, TYPE_METAKOM\n    breq    mw_cm'
        : ''
    }
    ldi     r23, 1                  ; Пустой/стертый слот (0x00/0xFF): 1 мс (сон ~14 с)
    rcall   DELAY_MS
    rjmp    idle_tick
mw_dal:
    rcall   EMU_DALLAS
    rjmp    idle_tick
do_read:
    rcall   OW_READ_ROM
    brcs    idle_tick
    ldi     r16, TYPE_DALLAS
    mov     r_key_type, r16
    rcall   SAVE_EE_SLOT
rw_ok:
    ldi     r16, COL_OK
    ldi     r20, 3
    rcall   LED_BLINK_N
    rcall   RESET_IDLE
    rjmp    it_show
do_write:
${
  config.includeRw1990
    ? `    rcall   RW1990_WRITE
    brcc    rw_ok
    sbic    PINB, PIN_DATA
    rjmp    idle_tick
    ldi     r16, COL_ERR
    ldi     r20, 2
    rcall   LED_BLINK_N
    rjmp    it_show`
    : '    rjmp    idle_tick'
}
${includePwm ? 'mw_cm:\n    rcall   EMU_CM' : ''}
idle_tick:
    dec     r_idle_sub              ; Делитель 256 × ~1.06 мс ≈ 272 мс
    brne    MAIN_LOOP
    inc     r_idle_lo
    ldi     r16, SLEEP_TICKS
    cp      r_idle_lo, r16
    brcs    it_chk
    rjmp    ENTER_SLEEP
it_chk:
    mov     r16, r_idle_lo
    andi    r16, 0x0F               ; Каждые ~4.3 с повторить режим + номер ключа
    brne    MAIN_LOOP
it_show:
    rcall   re_show
    rjmp    MAIN_LOOP

on_short:
    cpi     r_mode, MODE_EMU_EE
    breq    sp_ee
    cpi     r_mode, MODE_UNIV
    breq    sp_univ
    cpi     r_mode, MODE_READ
    brne    to_read
    ldi     r_mode, MODE_WRITE_RW
    ldi     r16, COL_WRITE
blink1:
    ldi     r20, 1
blink_mode:
    mov     r_led_col, r16
    mov     r_led_cnt, r20
    rjmp    LED_BLINK_N
sp_ee:
    inc     r_slot
    cpi     r_slot, EE_SLOTS
    brlo    sp_ee_ok
    clr     r_slot
sp_ee_ok:
    mov     r_ee_dirty, r_mode
load_show_ee:
    rcall   LOAD_EE_SLOT
    mov     r16, r_slot
    rjmp    blink_slot
sp_univ:
    inc     r_slot
    cpi     r_slot, UNIV_COUNT
    brlo    sp_u_ok
    clr     r_slot
sp_u_ok:
    rcall   LOAD_UNIV_SLOT
LED_SHOW_UNIV:
    ldi     r16, COL_UNIV
blink_slot:
    mov     r20, r_slot
    inc     r20
    rjmp    blink_mode
to_read:
    ldi     r_mode, MODE_READ
    ldi     r16, COL_READ
    rjmp    blink1
go_emu_ee:
    ldi     r_mode, MODE_EMU_EE
    rcall   LOAD_LAST_SLOT
    rjmp    load_show_ee

MEASURE_KEY:
    clr     r16
    ldi     r23, 30
    rcall   DELAY_MS
    sbic    PINB, PIN_KEY
    ret
    clr     r20
    inc     r16
mk_lp:
    ldi     r23, 10
    rcall   DELAY_MS
    sbic    PINB, PIN_KEY
    ret
    inc     r20
    cpi     r20, LONG_PRESS_10
    brlo    mk_lp
    inc     r16
    ret

RESET_IDLE:
    clr     r_idle_lo
    clr     r_idle_sub
    ret

; [SEC:WS2812]
; WS2812B @ 9.6 МГц (12 тактов/бит = 1.25 мкс): 0=3/9, 1=7/5 тактов
re_show:
    mov     r16, r_led_col
    mov     r20, r_led_cnt
LED_BLINK_N:
    ldi     ZL, low(COLOR_TABLE*2)
    ldi     ZH, high(COLOR_TABLE*2)
    add     ZL, r16
    clr     r17
    adc     ZH, r17
    lpm                             ; Загрузить 6-битный цвет в r0 (r20 не портится!)
    ldi     r18, (1<<PIN_VDD_LED)|(1<<PIN_KEY)|(1<<PIN_DIN)
    ldi     r19, (1<<PIN_VDD_LED)|(1<<PIN_KEY)
lbn_lp:
    ldi     r16, (1<<PIN_KEY)       ; PB0=0, PB2=0 (темная пауза перед каждой вспышкой)
    out     PORTB, r16
    ldi     r23, 140
    rcall   DELAY_MS
    out     PORTB, r19              ; PB2=1
    ldi     r23, 10                 ; Стабилизация питания WS2812B (10 мс)
    rcall   DELAY_MS
    mov     r21, r0                 ; Распаковать G (5:4), R (3:2), B (1:0)
    lsl     r21
    lsl     r21
    ldi     r23, 3
ws_g3:
    clr     r16
    sbrc    r21, 7
    subi    r16, ${step2SubHex}              ; +2*LED_STEP (mod 256)
    sbrc    r21, 6
    subi    r16, ${step1SubHex}              ; +1*LED_STEP (mod 256)
    lsl     r21
    lsl     r21
    rcall   ws_byte
    dec     r23
    brne    ws_g3
    ldi     r23, 140                ; Держит PB0=0 140 мс (авто-latch > 50 мкс, PB2=1)
    rcall   DELAY_MS
    dec     r20
    brne    lbn_lp
    ret
ws_byte:
    ldi     r17, 8
ws_bit:
    out     PORTB, r18              ; [T=0]
    sbrc    r16, 7                  ; [1/2]
    rjmp    ws_one                  ; [2]
    out     PORTB, r19              ; [T=3] T0H=312.5 нс
    rjmp    w0_a                    ; [5]
w0_a:
    rjmp    w0_b                    ; [7]
w0_b:
    lsl     r16                     ; [8]
    dec     r17                     ; [9]
    brne    ws_bit                  ; [11]
    ret
ws_one:
    rjmp    w1_a                    ; [5]
w1_a:
    nop                             ; [6]
    out     PORTB, r19              ; [T=7] T1H=729.2 нс
    lsl     r16                     ; [8]
    dec     r17                     ; [9]
    brne    ws_bit                  ; [11]
    ret

; [SEC:DALLAS]
EMU_DALLAS:
    rcall   ed_wlo                  ; ~1.06 мс слушаем PB4=0 (защита от зависания)
    brcc    ed_rst
    ret
ed_rst:
    ldi     r22, 180
    rcall   DELAY_US
    sbic    PINB, PIN_DATA
    ret
ed_rel:
    rcall   ed_whi
    brcs    ed_ret
    ldi     r22, 30
    rcall   DELAY_US
    ldi     r22, 120
    rcall   OW_PULSE_LOW
    ldi     r17, 8
    clr     r16
ed_cmd:
    rcall   ed_wlo
    brcs    ed_ret
    ldi     r22, 18
    rcall   DELAY_US
    lsr     r16
    sbic    PINB, PIN_DATA
    ori     r16, 0x80
ed_chi:
    rcall   ed_whi
    brcs    ed_ret
    dec     r17
    brne    ed_cmd
    cpi     r16, 0x33
    brne    ed_ret
    rcall   buf_prep
ed_blp:
    ld      r16, X+
    ldi     r17, 8
ed_bit:
    rcall   ed_wlo
    brcs    ed_ret
    ror     r16
    brcs    ed_1
    ldi     r22, 30
    rcall   OW_PULSE_LOW
ed_1:
    rcall   ed_whi
    brcs    ed_ret
    dec     r17
    brne    ed_bit
    dec     r20
    brne    ed_blp
ed_ret:
    ret
ed_whi:
    ldi     r19, (1<<PIN_DATA)      ; Ждать PB4=1 (таймаут ~1.06 мс)
    rjmp    ed_wp
ed_wlo:
    clr     r19                     ; Ждать PB4=0 (таймаут ~1.06 мс)
ed_wp:
    clc
    ldi     r21, 9                  ; Мин. 8×133 мкс ≈ 1.06 мс (макс. 1.20 мс)
ed_wlp:
    in      r18, PINB
    eor     r18, r19
    sbrs    r18, PIN_DATA           ; Совпало -> ret с C=0
    ret
    dec     r22
    brne    ed_wlp
    dec     r21
    brne    ed_wlp
    rjmp    ow_err
${pwmBlock}
; [SEC:OW_MASTER]
OW_READ_ROM:
    rcall   OW_RESET
    brcs    ow_err
    ldi     r16, 0x33
    rcall   OW_WRITE_BYTE
    rcall   buf_prep
    clr     r18
    ldi     r21, 0x8C
orr_lp:
    rcall   OW_READ_BYTE
    st      X+, r16
    cpi     r20, 1
    breq    orr_chk
    ldi     r17, 8
crc_bt:
    mov     r19, r18
    eor     r19, r16
    lsr     r18
    sbrc    r19, 0
    eor     r18, r21
    lsr     r16
    dec     r17
    brne    crc_bt
orr_chk:
    dec     r20
    brne    orr_lp
    cp      r18, r16
    brne    ow_err
    clc
    ret
ow_err:
    sec
    ret
OW_RESET:
    ldi     r22, 210                ; 210 + 256(r22=0) ≈ 485 мкс LOW
    sbi     DDRB, PIN_DATA
    rcall   DELAY_US
    rcall   DELAY_US
    cbi     DDRB, PIN_DATA
    ldi     r22, 70
    rcall   DELAY_US
    sbic    PINB, PIN_DATA
    rjmp    ow_err
    ldi     r22, 200
    rcall   DELAY_US
    clc
    ret
OW_WRITE_BYTE:
    ldi     r17, 8
owb_lp:
    ror     r16
    rcall   OW_WRITE_BIT
    dec     r17
    brne    owb_lp
    clc                             ; Гарантировать C=0 (успех) для rw_rc
    ret
OW_WRITE_BIT:
    ldi     r22, 60
    brcc    owb_0
    ldi     r22, 6
owb_0:
    rcall   OW_PULSE_LOW
    ldi     r22, 10
    brcc    owb_1
    ldi     r22, 64
owb_1:
    rjmp    DELAY_US
OW_READ_BYTE:
    ldi     r17, 8
    clr     r16
owrb_lp:
    ldi     r22, 4
    rcall   OW_PULSE_LOW
    ldi     r22, 10
    rcall   DELAY_US
    lsr     r16
    sbic    PINB, PIN_DATA
    ori     r16, 0x80
    ldi     r22, 55
    rcall   DELAY_US
    dec     r17
    brne    owrb_lp
    ret
OW_PULSE_LOW:
    sbi     DDRB, PIN_DATA
    rcall   DELAY_US
    cbi     DDRB, PIN_DATA
    ret
${rw1990Block}
; [SEC:EEPROM]
LOAD_LAST_SLOT:
    ldi     r17, EE_LAST_SLOT
    rcall   EE_READ
    cpi     r16, EE_SLOTS
    brlo    lls_ok
    clr     r16
lls_ok:
    mov     r_slot, r16
    ret
LOAD_EE_SLOT:
    rcall   slot_prep
    rcall   EE_READ
    mov     r_key_type, r16
le_lp:
    inc     r17
    rcall   EE_READ
    st      X+, r16
    dec     r20
    brne    le_lp
    ret
SAVE_EE_SLOT:
    rcall   slot_prep
    mov     r16, r_key_type
    rcall   EE_WRITE
se_lp:
    inc     r17
    ld      r16, X+
    rcall   EE_WRITE
    dec     r20
    brne    se_lp
save_last:
    ldi     r17, EE_LAST_SLOT
    mov     r16, r_slot
    rjmp    EE_WRITE
LOAD_UNIV_SLOT:
    ldi     ZL, low(UNIV_KEYS*2)
    ldi     ZH, high(UNIV_KEYS*2)
    rcall   slot_prep
    add     ZL, r17
    clr     r17
    adc     ZH, r17
    lpm     r_key_type, Z+
lu_lp:
    lpm     r16, Z+
    st      X+, r16
    dec     r20
    brne    lu_lp
    ret
slot_prep:
    mov     r17, r_slot
    lsl     r17
    lsl     r17
    lsl     r17
    add     r17, r_slot
buf_prep:
    ldi     XL, low(KEY_BUF)
    ldi     r20, 8
    ret
EE_READ:
    sbic    EECR, EE_EEPE
    rjmp    EE_READ
    out     EEARL, r17
    sbi     EECR, EE_EERE
    in      r16, EEDR
    ret
EE_WRITE:
    sbic    EECR, EE_EEPE
    rjmp    EE_WRITE
    out     EEARL, r17
    out     EEDR, r16
    sbi     EECR, EE_EEMPE
    sbi     EECR, EE_EEPE
    ret
; Задержки @ 9.6 МГц: 10 тактов/шаг (~1.042 мкс); DELAY_MS затирает r21, r22, r23
DELAY_US:
    push    r22
    pop     r22
    rjmp    du_1
du_1:
    nop
    dec     r22
    brne    DELAY_US
    ret
DELAY_MS:
    ldi     r21, 4
dmi:
    ldi     r22, 239
    rcall   DELAY_US
    dec     r21
    brne    dmi
    dec     r23
    brne    DELAY_MS
    ret

; [SEC:TABLES]
; Таблица цветов WS2812B (10 × 1 Б = 10 Б, формат 0b00_GG_RR_BB)
COLOR_TABLE:
${colorTableLines.join('\n')}

; Вездеходы Flash (${universalKeys.length} × 9 = ${univBytesArr.length} Б, без паддинга)
${univComments.join('\n')}
UNIV_KEYS:
${univTableLines.join('\n')}

; Образ EEPROM (7 слотов × 9 Б = 63 Б + 0x3F last_slot = 64/64 Б)
.eseg
.org 0x00
${eepromTableLines.join('\n')}
.org EE_LAST_SLOT
    .db 0x00
`;

  const draft = buildCode('0', '0');
  const measured = measureAsmFlash(draft);
  const flashWords = measured.totalWords;
  const flashUsed = flashWords * 2;
  const code = buildCode(String(flashUsed), String(flashWords));

  const sw = measured.sectionWords;
  const sections: AsmSectionMeta[] = [
    { id: 'header', label: 'Векторы и константы', marker: '; [SEC:HEADER]', flashBytes: (sw.header ?? 0) * 2 },
    { id: 'init', label: 'Инициализация и сон', marker: '; [SEC:INIT]', flashBytes: (sw.init ?? 0) * 2 },
    { id: 'button', label: 'Кнопка и автоматы', marker: '; [SEC:BUTTON]', flashBytes: (sw.button ?? 0) * 2 },
    { id: 'ws2812', label: 'Драйвер WS2812B', marker: '; [SEC:WS2812]', flashBytes: (sw.ws2812 ?? 0) * 2 },
    { id: 'dallas', label: 'Эмуляция Dallas DS1990A', marker: '; [SEC:DALLAS]', flashBytes: (sw.dallas ?? 0) * 2 },
    ...(includePwm
      ? [{ id: 'cyfral', label: 'Cyfral / Metakom (общий)', marker: '; [SEC:CYFRAL]', flashBytes: (sw.cyfral ?? 0) * 2 }]
      : []),
    { id: 'ow_master', label: 'Чтение 1-Wire и CRC-8', marker: '; [SEC:OW_MASTER]', flashBytes: (sw.ow_master ?? 0) * 2 },
    ...(config.includeRw1990
      ? [{ id: 'rw1990', label: 'Запись RW1990', marker: '; [SEC:RW1990]', flashBytes: (sw.rw1990 ?? 0) * 2 }]
      : []),
    { id: 'eeprom', label: 'EEPROM и задержки', marker: '; [SEC:EEPROM]', flashBytes: (sw.eeprom ?? 0) * 2 },
    { id: 'tables', label: 'Цвета и вездеходы Flash', marker: '; [SEC:TABLES]', flashBytes: (sw.tables ?? 0) * 2 },
  ];

  const makefile = `# Makefile для сборки и прошивки ATtiny13A (9.6 МГц)
MCU     = t13
PROG    = usbasp
TARGET  = attiny13_key_emu

LFUSE   = 0x7A
HFUSE   = 0xFF

all: $(TARGET).hex

$(TARGET).hex: $(TARGET).asm
\tavra -I . $(TARGET).asm

fuses:
\tavrdude -c $(PROG) -p $(MCU) -U lfuse:w:$(LFUSE):m -U hfuse:w:$(HFUSE):m

flash: $(TARGET).hex
\tavrdude -c $(PROG) -p $(MCU) -U flash:w:$(TARGET).hex:i

eeprom: eeprom.hex
\tavrdude -c $(PROG) -p $(MCU) -U eeprom:w:eeprom.hex:i

full: fuses flash eeprom

clean:
\trm -f $(TARGET).hex $(TARGET).eep.hex $(TARGET).obj $(TARGET).cof
`;

  return {
    code,
    makefile,
    sections,
    flashUsed,
    flashTotal: 1024,
    flashWords,
    sramUsed: 30,
    sramTotal: 64,
    eepromUsed: 64,
    eepromTotal: 64,
    lfuse: '0x7A',
    hfuse: '0xFF',
  };
}
