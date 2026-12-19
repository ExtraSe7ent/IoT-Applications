# P0 hardware check log

Inspection of the shared greenhouse board. The Uno has only been read, never written. The ESP32 was flashed with our diagnostic firmware (`firmware/esp32-diag`) on 2026-12-18, and reflashed twice on 2026-12-19 to add commands, each time with the owner's go-ahead.

## 2026-12-18 · Arduino Uno

- Port `/dev/cu.usbmodem143401`, USB `VID:PID=2341:0043` (genuine Uno R3, ATmega16U2 USB bridge).
- **Serial at 9600**: one line about every 2.4 s, for example `T:24.3,H:58,RAIN_ADC:1023,WET:0%`.
  - The temperature has a decimal place, so this DHT11 reports 0.1 °C. That contradicts the whole-number data in Old's DB, which was probably rounded by the firmware running at the time. Revisit the chip version and valid range in `research/loc-nhieu.md`.
  - `RAIN_ADC:1023` / `WET:0%`: the rain sensor input reads full scale. *(Corrected later the same day: the sensor is fitted; 1023 means dry. See the side-by-side test below.)*
- **Not the instructor's `uno_dht` firmware.** That one prints only `T:..,H:..`, and no code in `Example/` or `Old/` prints `RAIN_ADC`. Someone else flashed this firmware.
- **Backup** (read via the bootloader with avrdude 8.0, nothing written):
  - `firmware/uno/backup/uno-flash-20261218.hex` (32 KB)
  - `firmware/uno/backup/uno-eeprom-20261218.hex` (1 KB)
- **Disassembly of the backup**:
  - The program sets the I2C slave address `TWAR = 0x10`, which is **address 0x08**, at flash 0x12E4.
  - The TWI interrupt vector points to a handler, so the Uno should still answer the ESP32 on I2C as before.
  - The 4-byte reply format is confirmed from the ESP32 side (see below).
- The flash also holds left-over pages from older sketches, from 0x2418 upward (`Smart Greenhouse`/LCD, `Mifare`/RFID card reader). Optiboot does not erase pages it does not rewrite. This is history of the shared board, not part of the running program.

### Decision
- The Uno is never modified. The ESP32 firmware is built around it.

## 2026-12-18 · ESP32

- Port `/dev/cu.usbserial-0001`, USB bridge CP2102 (`VID:PID=10C4:EA60`).
- **Chip: ESP32-D0WD-V3, revision v3.1**: dual core, 240 MHz, Wi-Fi + Bluetooth, 40 MHz crystal, **4 MB flash** (manufacturer 0x85), flash at 3.3 V. This chip is the one used in ESP32-WROOM-32E modules. PlatformIO board: `esp32dev`.
- **Running firmware: someone else's**, not Old's and not the instructor's. Its log is in Vietnamese without accents (`Khoi dong #154`, `B3 FSM`), boot count 154.
  - It tries a Wi-Fi network, falls back to its own access point with a web page, writes to an LCD, and runs a pump FSM (run limit 10 s, cooldown 10 s).
- **Board display: character LCD with an I2C backpack at address 0x27** (the log shows `LCD I2C 0x27: Welcome to BCSE!`).
- **Uno link confirmed**: the log prints `raw_t=243 raw_h=590 t=24.3C h=59.0%`, so the 4-byte I2C read from the Uno at 0x08 returns temperature ×10 and humidity ×10, the same as the instructor's protocol. The ESP32 firmware can rely on it, and the Uno stays untouched.
- **No ESP32 backup is kept**: the owner asked for none. A full read was made and then deleted the same day. Only the Uno is backed up.

## 2026-12-18 · Motors (diagnostic firmware `firmware/esp32-diag`)
- **Motor 1 (GPIO5/17, A4950 U9, connector J9) is the pump**, confirmed by the owner watching the board: IN1 low, PWM on IN2, 70 % after a 300 ms kick at 100 %.
- Motor 2 (GPIO23/22, U3, J10) is the fan, which is broken and is not used by the product.
- **Pump blips on every ESP32 reset** (flashing, the EN button, or a serial port opening): reported by the owner. Likely cause: motor 1 IN1 is GPIO5, a strapping pin with an internal pull-up during reset and the ROM bootloader, so the A4950 sees IN1 high and IN2 not driven and runs the pump until `setup()` drives GPIO5 low. Firmware cannot act before its own code runs; the main firmware drives the motor pins low as its first statement, and avoids resets in normal operation. Not yet confirmed with a meter.

## 2026-12-18 · Sensors (read from the ESP32 over I2C, Uno USB unplugged)
- Wiring per the schematic: the DHT11 (temperature **and** humidity, one sensor) is on the **Uno** (J19 → D8); the ESP32's own DHT connector J1 (IO14) was taken to be unused *(not proven: see the schematic re-read below)*. The rain sensor input is on the **Uno** (J15 → A2).
- I2C read from the Uno at 0x08 works with the Uno powered by the board alone: `raw t=244 h=590 → 24.4 °C, 59.0 %`, then `243/590` a minute later. Humidity arrives as a whole number (×10 = 590), temperature with 0.1 °C.
- Rain: the Uno's own serial line shows `RAIN_ADC:1023, WET:0%` (input at full scale; *later found to mean "dry", not "not fitted"*). The 4 bytes the ESP32 reads carry temperature and humidity only. Whether the Uno sends rain in further bytes has not been tested (it needs a diagnostic command that reads more than 4 bytes). Until then, **the ESP32 cannot read rain**.

## 2026-12-18 · Pump minimum power
- Stepped motor 1 through 15, 20, 25, 30, 35, 40, 50 %, 3 s each with a 300 ms kick at 100 % and about 4 s off between steps (start times 0, 7, 14, 21, 28, 35, 42 s). Owner's observation (repeated with beeps announcing each step, and again at 15 % for 10 s): at **15–50 % the pump runs only for the kick (about 0.5 s heard) and then stops**. At 70 % it ran continuously (10 s and 149 s runs). So the hold threshold with the current drive is **between 50 % and 70 %**.
- Drive used: 20 kHz PWM on IN2 with IN1 low, which is the A4950's fast-decay (coast) mode. Slow decay (brake between pulses) or a lower PWM frequency would likely lower the threshold; not tried yet.
- Next steps run: 55, 60, 65, 70 % for 6 s each, announced by 1–4 beeps.
- Narrowing run (50, 55, 60 %, 6 s each): the owner saw the pump hold at **60 %** for the full 6 s; 50 % and 55 % stopped after the kick. 60 % was then repeated once on its own (1 beep, 6 s).
- Owner's verdict: **60 % is the pump minimum**. It pumps slowly but keeps pumping, unlike 55 %. CONTRACT `pumpMinPower` default set to 60.

## Summary of P0 (updated 2026-12-19)
| Part | Status |
|---|---|
| Pump | Motor 1 (GPIO5/17, J9). Minimum power 60 % after a 300 ms kick. Blips on every ESP32 reset (GPIO5 strapping pin) |
| Fan | Motor 2 (GPIO23/22). Broken, never used |
| Temperature + humidity | One DHT11 (generic module, marked "V128") on the Uno; the ESP32 reads I2C bytes 1–4 from 0x08 (×10 values). Nothing on the ESP32's J1. Works |
| Rain sensor | On the Uno (A2), fitted and working (wet 153–208, dry 1018–1023); the Uno forwards it in I2C bytes 5–6 (found 2026-12-19) |
| Buzzer | GPIO21, works |
| Board display | Character LCD 16×2 with PCF8574 backpack at 0x27; our driver writes both lines correctly (2026-12-19) |
| Ceiling light | J13 (GPIO12), seen on 2026-12-19 |
| Uno | Someone else's firmware, never modified, backed up in `firmware/uno/backup/` |

## 2026-12-18 · Schematic re-read (rev 1.0.1, pages 3 and 4, rendered and checked by eye)
- **The board has a DHT11 connector on both controllers**: J19 on the Uno (pin 2 → R5 → `DATA_RH2` → D8, 3.3 kΩ pull-up R6) and J1 on the ESP32 (pin 2 → R28 → `DATA_RH` → IO14, pull-up R27). The schematic is not wrong; it allows either. Which one the sensor cable is plugged into is a physical fact, not a schematic one.
- **Rain sensor (YL-83) connector J15 exists only on the Uno**: pin 4 → R78 → `ADC-U1` → A2. The ESP32 has a spare analog header J18 (`ADC_E1` → IO4) but no rain sensor drawn on it.
- Evidence so far: the Uno reports changing temperature and humidity (24.3/24.4 °C, 58/59 %), so a DHT11 is on J19. A second DHT11 on J1 has not been ruled out. `RAIN_ADC:1023` fits both "nothing plugged in" and "YL-83 fitted and dry" (its analog output is high when dry), so it does not settle the rain question.
- Decisive tests: (1) look at which labelled connector each cable enters; (2) breathe on the DHT11 and watch which controller's humidity rises; (3) wet the rain plate and watch `RAIN_ADC` on the Uno's serial; (4) optionally, have the ESP32 try to read a DHT11 on IO14 (needs a reflash of the diagnostic firmware).

## 2026-12-18 · Side-by-side test: Uno serial vs ESP32 I2C, pump at 100 %
Raw log: `research/p0-data/2026-12-18-uno-vs-esp32-pump100.log` (110 s; Uno serial read only, nothing written to the Uno; pump at 100 % from 25 s to 58 s).
- **Rain sensor is fitted and works, on the Uno.** The owner had just wetted it: `RAIN_ADC:153, WET:85%`, rising steadily to 190 / 81 % as it dried. This corrects the earlier note that it was not fitted (1023 meant dry).
- **Rain does not reach the ESP32.** The 4-byte I2C reply carries temperature and humidity only. Whether the Uno sends rain in extra bytes is still untested.
- **The ESP32's temperature and humidity are exactly the Uno's** (24.2 °C / 59 % on both sides throughout), so the readings the ESP32 uses come from the DHT11 on the Uno via I2C.
- **Sentinel on Uno restart:** the first ESP32 read after the Uno restarted (opening its serial port resets it) returned `t=32767 h=32767` (0x7FFF). The Uno sends 0x7FFF while it has no reading yet. The firmware must treat 0x7FFF as MISSING, never as a value.
- **Humidity did not change during 33 s of pump at 100 %** (59 % before, during and 50 s after). The pump water does not reach the DHT11 enough to move room humidity, so this test cannot locate the sensor. A breath test on the DHT11 is the decisive one.
- A second DHT11 on the ESP32's own J1 (IO14) is still not ruled out; it needs the ESP32 to try reading IO14 (diagnostic reflash).

## 2026-12-19 · Ceiling light, rain over I2C, DHT11 marking
- **Ceiling light = J13 (GPIO12).** Diagnostic command `l12 100 8` (two beeps first): the owner saw the ceiling light come on. `l13 100 5` (J11, GPIO13, one beep) was also run; the owner reported light only after the two beeps.
- **The Uno sends 6 bytes over I2C, not 4.** The diagnostic firmware gained a `uno8` command (reflashed onto the ESP32 with the owner's go-ahead; the Uno untouched). Reply, big-endian int16 each:
  - wet plate (just wetted): `00 EB 01 F4 00 CE FF FF` → 23.5 °C, 50.0 %RH, rain ADC 206, rising 206 → 207 → 208 over ~4 s as it dried;
  - dry plate (minutes later): `00 EA 01 F4 03 FA FF FF` → 23.4 °C, 50.0 %RH, rain ADC 1018–1019.
  - Bytes 7–8 are `FF FF`: nothing sent past byte 6. Bytes 1–4 are unchanged from the instructor's format, so 4-byte readers still work.
  - Rain ADC matches the Uno's own serial line from 2026-12-18 (wet 153–190, dry 1023). The Uno's `WET:85%` at ADC 153 fits `wetPercent = (1023 − adc) × 100 / 1023`.
- **Path of the rain reading:** YL-83 plate → module analog output → J15 → Uno A2 (10-bit ADC) → Uno I2C slave 0x08 (A4 SDA, A5 SCL) → ESP32 I2C master (GPIO33 SDA, GPIO32 SCL).
- **No DHT11 on the ESP32's J1:** the owner checked; nothing is plugged in. One DHT11 only, on the Uno.
- **DHT11 marking:** a generic blue module (silkscreen "DHT11模块" and "V128", red LED, pins VCC/DATA/GND), the kind the instructor used; no ASAIR or AOSONG name. The model (and so its rated range) cannot be told from the marking; the range stays −20–60 °C, 5–95 %RH by choice.
- **I2C bus scan:** exactly two devices answer, `0x08` (Uno) and `0x27` (LCD).
- **LCD:** a minimal HD44780 4-bit driver over the PCF8574 (as in the instructor's `lcd.h`, written for our diagnostic firmware; no library, because `LiquidCrystal_I2C` calls `Wire.begin()` on 21/22 and takes the buzzer pin) wrote `Nha kinh P0 LCD` / `0123456789ABCDEF`. The owner confirmed both lines, all 16 columns, show correctly.
- Raw serial log of all of the above: `research/p0-data/2026-12-19-light-rain-lcd.log`.

## 2026-12-19 · Real readings through the whole server path
- Stand-in for the product firmware: `BE/scripts/p0-serial-bridge.ts` (`npm run bridge:p0 -- <minutes>`). Every 5 s it sends `uno8` to the diagnostic firmware over USB, decodes the 6 bytes (`BE/scripts/p0-bridge-decode.ts`, 11 tests built from the real log lines), validates the message with the contract's zod schema, and publishes it as the Node (node account, TLS with our CA). It drives nothing: Commands get `REJECTED` / `READ_ONLY_BRIDGE`.
- Run 15:50–15:55 local, stopped early by the owner: **64 readings stored**, `seq` 1–64 with no gap and no duplicate, 23.2 °C / 51 %RH throughout, rain 0 % wet, all `GOOD`, `is_simulated = 0`. Raw CSV: `research/p0-data/2026-12-19-bridge-0850.csv`.
- After the stop, the broker holds the Last Will `{"v":1,"state":"OFFLINE"}` as the retained status.
