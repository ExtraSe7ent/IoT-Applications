#include "uno_decode.h"

namespace gh {

namespace {
constexpr int16_t NO_READING = 0x7FFF;
constexpr int ADC_MAX = 1023;

int16_t int16At(const uint8_t* b, size_t i) { return static_cast<int16_t>((b[i] << 8) | b[i + 1]); }
bool inside(float v, float lo, float hi) { return v >= lo && v <= hi; }
}  // namespace

int8_t wetPercentFromAdc(int adc) {
  if (adc < 0 || adc > ADC_MAX) return -1;
  return static_cast<int8_t>(((ADC_MAX - adc) * 100 + ADC_MAX / 2) / ADC_MAX);  // rounded
}

Sample decodeUno(const uint8_t* bytes, size_t n) {
  Sample s;
  if (bytes == nullptr || n < 4) return s;  // I2C_TIMEOUT, no values, no rain
  if (n >= 6) s.wetPercent = wetPercentFromAdc(int16At(bytes, 4));
  const int16_t t10 = int16At(bytes, 0), h10 = int16At(bytes, 2);
  if (t10 == NO_READING || h10 == NO_READING) {
    s.error = SensorError::SENSOR_ERROR;
    return s;
  }
  s.hasValues = true;
  s.temperature = t10 / 10.0f;
  s.humidity = h10 / 10.0f;
  s.error = inside(s.temperature, T_MIN, T_MAX) && inside(s.humidity, H_MIN, H_MAX) ? SensorError::NONE : SensorError::OUT_OF_RANGE;
  return s;
}

}  // namespace gh
