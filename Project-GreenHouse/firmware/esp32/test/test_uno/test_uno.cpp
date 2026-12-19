// Uno reply decoding. Byte strings are copied from the real serial log
// Plan/research/p0-data/2026-12-19-light-rain-lcd.log (same cases as BE/test/p0-bridge-decode.test.ts).
#include <unity.h>
#include "uno_decode.h"

using namespace gh;

void setUp() {}
void tearDown() {}

static void real_wet_plate_line() {
  const uint8_t b[] = {0x00, 0xEB, 0x01, 0xF4, 0x00, 0xCE};
  Sample s = decodeUno(b, 6);
  TEST_ASSERT_TRUE(s.hasValues);
  TEST_ASSERT_EQUAL(SensorError::NONE, s.error);
  TEST_ASSERT_FLOAT_WITHIN(0.001, 23.5, s.temperature);
  TEST_ASSERT_FLOAT_WITHIN(0.001, 50.0, s.humidity);
  TEST_ASSERT_EQUAL_INT8(80, s.wetPercent);  // adc 206
}

static void real_dry_plate_line() {
  const uint8_t b[] = {0x00, 0xEA, 0x01, 0xF4, 0x03, 0xFA};
  Sample s = decodeUno(b, 6);
  TEST_ASSERT_FLOAT_WITHIN(0.001, 23.4, s.temperature);
  TEST_ASSERT_EQUAL_INT8(0, s.wetPercent);  // adc 1018 -> 0.49 % -> 0
}

static void negative_temperature_is_signed() {
  const uint8_t b[] = {0xFF, 0xCE, 0x01, 0xF4, 0x03, 0xFF};
  Sample s = decodeUno(b, 6);
  TEST_ASSERT_FLOAT_WITHIN(0.001, -5.0, s.temperature);
  TEST_ASSERT_EQUAL(SensorError::NONE, s.error);
}

static void no_reading_yet_is_a_sensor_error_never_a_value() {
  const uint8_t b[] = {0x7F, 0xFF, 0x7F, 0xFF, 0x03, 0xFF};
  Sample s = decodeUno(b, 6);
  TEST_ASSERT_FALSE(s.hasValues);
  TEST_ASSERT_EQUAL(SensorError::SENSOR_ERROR, s.error);
  TEST_ASSERT_EQUAL_INT8(0, s.wetPercent);  // rain still known
}

static void out_of_range_keeps_the_value() {
  const uint8_t b[] = {0x02, 0xD0, 0x02, 0x62, 0x03, 0xFF};  // 72.0 °C, 61.0 %
  Sample s = decodeUno(b, 6);
  TEST_ASSERT_TRUE(s.hasValues);
  TEST_ASSERT_EQUAL(SensorError::OUT_OF_RANGE, s.error);
  TEST_ASSERT_FLOAT_WITHIN(0.001, 72.0, s.temperature);
}

static void range_limits_are_inside() {
  const uint8_t b[] = {0x02, 0x58, 0x03, 0xB6, 0x03, 0xFF};  // 60.0 °C, 95.0 %
  TEST_ASSERT_EQUAL(SensorError::NONE, decodeUno(b, 6).error);
}

static void no_answer_is_an_i2c_timeout() {
  Sample s = decodeUno(nullptr, 0);
  TEST_ASSERT_FALSE(s.hasValues);
  TEST_ASSERT_EQUAL(SensorError::I2C_TIMEOUT, s.error);
  TEST_ASSERT_EQUAL_INT8(-1, s.wetPercent);
}

static void four_bytes_give_values_without_rain() {
  const uint8_t b[] = {0x00, 0xF3, 0x02, 0x4E};  // the instructor's 4-byte format
  Sample s = decodeUno(b, 4);
  TEST_ASSERT_EQUAL(SensorError::NONE, s.error);
  TEST_ASSERT_FLOAT_WITHIN(0.001, 24.3, s.temperature);
  TEST_ASSERT_FLOAT_WITHIN(0.001, 59.0, s.humidity);
  TEST_ASSERT_EQUAL_INT8(-1, s.wetPercent);
}

static void impossible_rain_adc_has_no_rain() {
  TEST_ASSERT_EQUAL_INT8(-1, wetPercentFromAdc(0x7FFF));
  TEST_ASSERT_EQUAL_INT8(-1, wetPercentFromAdc(-1));
  TEST_ASSERT_EQUAL_INT8(85, wetPercentFromAdc(153));
  TEST_ASSERT_EQUAL_INT8(100, wetPercentFromAdc(0));
  TEST_ASSERT_EQUAL_INT8(0, wetPercentFromAdc(1023));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(real_wet_plate_line);
  RUN_TEST(real_dry_plate_line);
  RUN_TEST(negative_temperature_is_signed);
  RUN_TEST(no_reading_yet_is_a_sensor_error_never_a_value);
  RUN_TEST(out_of_range_keeps_the_value);
  RUN_TEST(range_limits_are_inside);
  RUN_TEST(no_answer_is_an_i2c_timeout);
  RUN_TEST(four_bytes_give_values_without_rain);
  RUN_TEST(impossible_rain_adc_has_no_rain);
  return UNITY_END();
}
