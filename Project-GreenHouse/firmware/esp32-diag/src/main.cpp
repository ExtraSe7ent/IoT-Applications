// P0 diagnostic firmware: identify which motor is the pump, where the ceiling light is,
// and check the buzzer and the Uno link. One output at a time, always time-limited.
//
// Serial commands (115200, end with Enter):
//   m1 <power%> <seconds>   run motor 1 (power 0-100, seconds 1-15)
//   m2 <power%> <seconds>   run motor 2
//   l13 <power%> <seconds>  light port J11 (GPIO13)
//   l12 <power%> <seconds>  light port J13 (GPIO12)
//   buzz                    short beep
//   uno                     read temperature/humidity from the Uno over I2C
//   uno8                    read 8 bytes from the Uno and print them in hex
//   scan                    list the addresses that answer on the I2C bus
//   lcd                     start the LCD at 0x27 and write two test lines
//   stop                    everything off now
#include <Arduino.h>
#include <Wire.h>

namespace pin {
constexpr int M1_IN1 = 5, M1_IN2 = 17;   // A4950 U9 -> J9 (schematic p.4)
constexpr int M2_IN1 = 23, M2_IN2 = 22;  // A4950 U3 -> J10
constexpr int LIGHT_J11 = 13, LIGHT_J13 = 12;
constexpr int BUZZER = 21;
constexpr int LED_R = 26, LED_G = 27;
constexpr int SDA = 33, SCL = 32;
}  // namespace pin

constexpr uint32_t MAX_RUN_MS = 15000;  // hard cap per run, whatever is typed
constexpr uint32_t KICK_MS = 300;       // motors start at 100 % to overcome static friction
constexpr uint8_t UNO_ADDR = 0x08;

struct Run {
  int pwmPin = -1;
  uint8_t duty = 0;      // 0-255 after the kick
  bool kicking = false;
  uint32_t startedMs = 0;
  uint32_t durationMs = 0;
  const char* name = "";
};
Run run;

void allOff() {
  for (int p : {pin::M1_IN2, pin::M2_IN2, pin::LIGHT_J11, pin::LIGHT_J13}) ledcWrite(p, 0);
  digitalWrite(pin::M1_IN1, LOW);
  digitalWrite(pin::M2_IN1, LOW);
  if (run.pwmPin >= 0) Serial.printf("[stop] %s off after %lu ms\n", run.name, millis() - run.startedMs);
  run = Run{};
}

void start(const char* name, int pwmPin, bool isMotor, int pct, int seconds) {
  allOff();
  pct = constrain(pct, 0, 100);
  uint32_t ms = constrain(seconds, 1, 15) * 1000UL;
  if (ms > MAX_RUN_MS) ms = MAX_RUN_MS;
  run.pwmPin = pwmPin;
  run.duty = pct * 255 / 100;
  run.kicking = isMotor && pct > 0;
  run.startedMs = millis();
  run.durationMs = ms;
  run.name = name;
  ledcWrite(pwmPin, run.kicking ? 255 : run.duty);
  Serial.printf("[start] %s power %d%% for %lu s%s\n", name, pct, ms / 1000, run.kicking ? " (kick 300 ms at 100%)" : "");
}

void readUno() {
  if (Wire.requestFrom(UNO_ADDR, (uint8_t)4) != 4) {
    Serial.println("[uno] no answer on I2C 0x08");
    return;
  }
  int16_t t = (Wire.read() << 8) | Wire.read();
  int16_t h = (Wire.read() << 8) | Wire.read();
  Serial.printf("[uno] raw t=%d h=%d -> %.1f C, %.1f %%\n", t, h, t / 10.0, h / 10.0);
}

// Ask the Uno for 8 bytes to see whether it sends anything (rain?) after temp/humidity.
void readUno8() {
  uint8_t got = Wire.requestFrom(UNO_ADDR, (uint8_t)8);
  Serial.printf("[uno8] got %u bytes:", got);
  while (Wire.available()) Serial.printf(" %02X", Wire.read());
  Serial.println();
}

// List every address that answers on the I2C bus (expect 0x08 Uno, 0x27 LCD).
void scanBus() {
  Serial.print("[scan] found:");
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) Serial.printf(" 0x%02X", a);
  }
  Serial.println();
}

// Minimal HD44780 16x2 driver over a PCF8574 backpack, on the Wire bus already started on 33/32.
// (A LiquidCrystal_I2C library would call Wire.begin() on 21/22 and take the buzzer pin.)
namespace lcd {
constexpr uint8_t ADDR = 0x27, BACKLIGHT = 0x08, ENABLE = 0x04, RS = 0x01;
void out(uint8_t v) { Wire.beginTransmission(ADDR); Wire.write(v | BACKLIGHT); Wire.endTransmission(); }
void nibble(uint8_t v) { out(v | ENABLE); delayMicroseconds(1); out(v & ~ENABLE); delayMicroseconds(50); }
void send(uint8_t b, uint8_t mode) { nibble((b & 0xF0) | mode); nibble(((b << 4) & 0xF0) | mode); }
void cmd(uint8_t c) { send(c, 0); if (c <= 2) delay(2); }  // clear and home need ~1.6 ms
void line(uint8_t row, const char* s) {
  cmd(0x80 | (row ? 0x40 : 0x00));
  for (int i = 0; i < 16; i++) send(*s ? *s++ : ' ', RS);
}
bool begin() {
  Wire.beginTransmission(ADDR);
  if (Wire.endTransmission() != 0) return false;
  delay(50);
  nibble(0x30); delay(5);  // 4-bit init sequence from the HD44780 datasheet
  nibble(0x30); delayMicroseconds(150);
  nibble(0x30);
  nibble(0x20);
  cmd(0x28);  // 4-bit, 2 lines, 5x8 font
  cmd(0x0C);  // display on, cursor off
  cmd(0x06);  // move right after each character
  cmd(0x01);  // clear
  return true;
}
}  // namespace lcd

void lcdTest() {
  if (!lcd::begin()) { Serial.println("[lcd] no answer at 0x27"); return; }
  lcd::line(0, "Nha kinh P0 LCD");
  lcd::line(1, "0123456789ABCDEF");
  Serial.println("[lcd] wrote: 'Nha kinh P0 LCD' / '0123456789ABCDEF'");
}

void handle(String line) {
  line.trim();
  char cmd[8] = {0};
  int a = 0, b = 0;
  int n = sscanf(line.c_str(), "%7s %d %d", cmd, &a, &b);
  if (n < 1) return;
  String c(cmd);
  if (c == "m1" && n == 3) start("motor 1", pin::M1_IN2, true, a, b);
  else if (c == "m2" && n == 3) start("motor 2", pin::M2_IN2, true, a, b);
  else if (c == "l13" && n == 3) start("light J11 (GPIO13)", pin::LIGHT_J11, false, a, b);
  else if (c == "l12" && n == 3) start("light J13 (GPIO12)", pin::LIGHT_J13, false, a, b);
  else if (c == "buzz") { ledcWriteTone(pin::BUZZER, 2000); delay(150); ledcWriteTone(pin::BUZZER, 0); Serial.println("[buzz] done"); }
  else if (c == "uno") readUno();
  else if (c == "uno8") readUno8();
  else if (c == "scan") scanBus();
  else if (c == "lcd") lcdTest();
  else if (c == "stop") allOff();
  else Serial.println("[?] commands: m1|m2|l13|l12 <power%> <seconds>, buzz, uno, uno8, scan, lcd, stop");
}

void setup() {
  // Outputs off before anything else.
  for (int p : {pin::M1_IN1, pin::M2_IN1, pin::LED_R, pin::LED_G}) { pinMode(p, OUTPUT); digitalWrite(p, LOW); }
  for (int p : {pin::M1_IN2, pin::M2_IN2, pin::LIGHT_J11, pin::LIGHT_J13}) { ledcAttach(p, 20000, 8); ledcWrite(p, 0); }
  ledcAttach(pin::BUZZER, 2000, 8);
  ledcWrite(pin::BUZZER, 0);
  Serial.begin(115200);
  Wire.begin(pin::SDA, pin::SCL);
  delay(200);
  Serial.println("\n[diag] ready. Everything is off.");
}

void loop() {
  static String line;
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n' || ch == '\r') { if (line.length()) handle(line); line = ""; }
    else if (line.length() < 40) line += ch;
  }
  if (run.pwmPin < 0) return;
  uint32_t elapsed = millis() - run.startedMs;
  if (run.kicking && elapsed >= KICK_MS) { run.kicking = false; ledcWrite(run.pwmPin, run.duty); }
  if (elapsed >= run.durationMs || elapsed >= MAX_RUN_MS) allOff();
}
