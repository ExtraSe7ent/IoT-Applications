// Ring buffer, sensor tracking, Chimes, Status LEDs and Board Display pages (CONTRACT §2.2, §2.6).
#include <string.h>
#include <initializer_list>
#include <unity.h>
#include "feedback.h"
#include "ring.h"
#include "sensor_track.h"

using namespace gh;

void setUp() {}
void tearDown() {}

namespace {
Sample good(float t = 23.4f, float h = 50.0f) {
  Sample s;
  s.hasValues = true;
  s.temperature = t;
  s.humidity = h;
  s.error = SensorError::NONE;
  s.wetPercent = 0;
  return s;
}
Sample bad() { return Sample{}; }  // I2C_TIMEOUT
}  // namespace

// ---- Ring ----

static void ring_keeps_order_and_drops_the_oldest_when_full() {
  Ring<int, 3> r;
  for (int i = 1; i <= 5; i++) r.push(i);
  TEST_ASSERT_EQUAL_UINT32(3, r.size());
  TEST_ASSERT_EQUAL_UINT32(2, r.dropped());
  TEST_ASSERT_EQUAL_INT(3, r.front());
  r.pop();
  TEST_ASSERT_EQUAL_INT(4, r.front());
  r.pop();
  r.pop();
  TEST_ASSERT_TRUE(r.empty());
  r.pop();  // popping an empty ring is harmless
  TEST_ASSERT_TRUE(r.empty());
}

// ---- SensorTrack ----

static void a_sample_is_valid_only_without_error_and_while_recent() {
  SensorTrack t;
  TEST_ASSERT_FALSE(t.valid(0));  // nothing read yet
  t.update(good(), 1000);
  TEST_ASSERT_TRUE(t.valid(1000 + SensorTrack::MAX_AGE_MS));
  TEST_ASSERT_FALSE(t.valid(1001 + SensorTrack::MAX_AGE_MS));
  Sample out = good(72.0f);
  out.error = SensorError::OUT_OF_RANGE;
  t.update(out, 2000);
  TEST_ASSERT_FALSE(t.valid(2000));
}

static void the_sensor_alert_waits_for_two_samples_in_a_row() {
  SensorTrack t;
  TEST_ASSERT_EQUAL(SensorTrack::Change::NONE, t.update(bad(), 0));
  TEST_ASSERT_FALSE(t.valid(0));  // the Pump stops on the first bad sample all the same
  TEST_ASSERT_EQUAL(SensorTrack::Change::NONE, t.update(good(), 2500));
  TEST_ASSERT_EQUAL(SensorTrack::Change::NONE, t.update(bad(), 5000));
  TEST_ASSERT_EQUAL(SensorTrack::Change::FAULT, t.update(bad(), 7500));
  TEST_ASSERT_TRUE(t.alert());
  TEST_ASSERT_EQUAL(SensorTrack::Change::NONE, t.update(bad(), 10000));
  TEST_ASSERT_EQUAL(SensorTrack::Change::NONE, t.update(good(), 12500));
  TEST_ASSERT_EQUAL(SensorTrack::Change::RECOVERED, t.update(good(), 15000));
  TEST_ASSERT_FALSE(t.alert());
}

// ---- Chimes ----

static void a_chime_plays_its_notes_then_falls_silent() {
  Chimes c;
  c.play(Chime::ON, 1000);
  TEST_ASSERT_EQUAL_UINT16(523, c.frequencyAt(1000));
  TEST_ASSERT_EQUAL_UINT16(0, c.frequencyAt(1130));    // the short gap
  TEST_ASSERT_EQUAL_UINT16(784, c.frequencyAt(1200));  // second, higher note
  TEST_ASSERT_TRUE(c.busy(1200));
  TEST_ASSERT_EQUAL_UINT16(0, c.frequencyAt(1320));
  TEST_ASSERT_FALSE(c.busy(1320));
}

static void off_falls_and_rejected_is_low() {
  Chimes c;
  c.play(Chime::OFF, 0);
  TEST_ASSERT_TRUE(c.frequencyAt(0) > c.frequencyAt(200));
  c.play(Chime::REJECTED, 0);
  TEST_ASSERT_TRUE(c.frequencyAt(0) < 300);
}

static void locate_repeats_its_tune_for_five_seconds() {
  Chimes c;
  c.play(Chime::LOCATE, 0);
  TEST_ASSERT_TRUE(c.busy(4999));
  TEST_ASSERT_EQUAL_UINT16(784, c.frequencyAt(3200));  // the tune restarts every 800 ms
  TEST_ASSERT_FALSE(c.busy(5000));
  TEST_ASSERT_EQUAL_UINT16(0, c.frequencyAt(5000));
}

static void the_alert_is_three_short_beeps_three_times() {
  Chimes c;
  c.play(Chime::ALERT, 0);
  int beeps = 0;
  bool was = false;
  for (uint32_t t = 0; t < 5000; t += 10) {
    bool on = c.frequencyAt(t) > 0;
    if (on && !was) beeps++;
    was = on;
  }
  TEST_ASSERT_EQUAL_INT(9, beeps);
}

// ---- LEDs ----

static void leds_follow_the_connection_and_alerts() {
  Leds l = ledsFor(true, false, 0);
  TEST_ASSERT_TRUE(l.green);
  TEST_ASSERT_FALSE(l.red);
  TEST_ASSERT_TRUE(ledsFor(false, false, 0).green);
  TEST_ASSERT_FALSE(ledsFor(false, false, 500).green);  // blinking
  l = ledsFor(true, true, 0);
  TEST_ASSERT_FALSE(l.green);
  TEST_ASSERT_TRUE(l.red);
  TEST_ASSERT_TRUE(ledsFor(false, true, 700).red);
}

// ---- Display ----

static ScreenState screen() {
  ScreenState s;
  s.hasSample = true;
  s.sample = good();
  return s;
}

// The owner's choice (2026-12-21): the screen shows the Reading and nothing else.
static void the_screen_shows_only_temperature_and_humidity() {
  const Lines l = compose(screen());
  TEST_ASSERT_EQUAL_STRING("Nhiet do: 23.4C", l.top);
  TEST_ASSERT_EQUAL_STRING("Do am:    50%", l.bottom);
}

static void without_a_valid_reading_it_shows_dashes() {
  ScreenState s = screen();
  s.sample = bad();
  Lines l = compose(s);
  TEST_ASSERT_EQUAL_STRING("Nhiet do: --.-C", l.top);
  TEST_ASSERT_EQUAL_STRING("Do am:    --%", l.bottom);
  s = ScreenState{};
  l = compose(s);
  TEST_ASSERT_EQUAL_STRING("Nhiet do: --.-C", l.top);
}

static void negative_and_wide_values_still_fit_sixteen_columns() {
  ScreenState s = screen();
  s.sample.temperature = -20.0f;
  s.sample.humidity = 100.0f;
  const Lines l = compose(s);
  TEST_ASSERT_EQUAL_STRING("Nhiet do: -20.0C", l.top);
  TEST_ASSERT_EQUAL_STRING("Do am:    100%", l.bottom);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(ring_keeps_order_and_drops_the_oldest_when_full);
  RUN_TEST(a_sample_is_valid_only_without_error_and_while_recent);
  RUN_TEST(the_sensor_alert_waits_for_two_samples_in_a_row);
  RUN_TEST(a_chime_plays_its_notes_then_falls_silent);
  RUN_TEST(off_falls_and_rejected_is_low);
  RUN_TEST(locate_repeats_its_tune_for_five_seconds);
  RUN_TEST(the_alert_is_three_short_beeps_three_times);
  RUN_TEST(leds_follow_the_connection_and_alerts);
  RUN_TEST(the_screen_shows_only_temperature_and_humidity);
  RUN_TEST(without_a_valid_reading_it_shows_dashes);
  RUN_TEST(negative_and_wide_values_still_fit_sixteen_columns);
  return UNITY_END();
}
