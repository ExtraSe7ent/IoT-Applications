#include "lcd.h"

#include <Arduino.h>
#include <Wire.h>
#include <string.h>

#include "config.h"

namespace lcd {

namespace {
constexpr uint8_t BACKLIGHT = 0x08, ENABLE = 0x04, RS = 0x01;
constexpr int CHARS_PER_STEP = 4;  // ≈4 ms of I2C per loop at 100 kHz

bool present = false;
char wanted[2][16], shown[2][16];
int cursorRow = -1, cursorCol = -1;

void out(uint8_t v) {
  Wire.beginTransmission(LCD_ADDR);
  Wire.write(v | BACKLIGHT);
  Wire.endTransmission();
}
void nibble(uint8_t v) {
  out(v | ENABLE);
  delayMicroseconds(1);
  out(v & ~ENABLE);
  delayMicroseconds(50);
}
void send(uint8_t b, uint8_t mode) {
  nibble((b & 0xF0) | mode);
  nibble(((b << 4) & 0xF0) | mode);
}
void command(uint8_t c) {
  send(c, 0);
  if (c <= 2) delay(2);  // clear and home need ~1.6 ms (setup only)
}
void fill(char (&row)[16], const char* text) {
  size_t n = text ? strlen(text) : 0;
  for (size_t i = 0; i < 16; i++) row[i] = i < n ? text[i] : ' ';
}
}  // namespace

bool begin() {
  Wire.beginTransmission(LCD_ADDR);
  present = Wire.endTransmission() == 0;
  if (!present) return false;
  delay(50);
  nibble(0x30);  // 4-bit init sequence from the HD44780 datasheet
  delay(5);
  nibble(0x30);
  delayMicroseconds(150);
  nibble(0x30);
  nibble(0x20);
  command(0x28);  // 4-bit, 2 lines, 5×8 font
  command(0x0C);  // display on, cursor off
  command(0x06);  // move right after each character
  command(0x01);  // clear
  memset(shown, ' ', sizeof shown);
  memset(wanted, ' ', sizeof wanted);
  return true;
}

void show(const char* top, const char* bottom) {
  fill(wanted[0], top);
  fill(wanted[1], bottom);
}

void step() {
  if (!present) return;
  int sent = 0;
  for (int r = 0; r < 2 && sent < CHARS_PER_STEP; r++) {
    for (int c = 0; c < 16 && sent < CHARS_PER_STEP; c++) {
      if (wanted[r][c] == shown[r][c]) continue;
      if (cursorRow != r || cursorCol != c) send(0x80 | (r ? 0x40 : 0x00) | c, 0);
      send(static_cast<uint8_t>(wanted[r][c]), RS);
      shown[r][c] = wanted[r][c];
      cursorRow = r;
      cursorCol = c + 1;
      sent++;
    }
  }
}

}  // namespace lcd
