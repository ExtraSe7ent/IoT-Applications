// Protocol against the shared fixtures in contract/fixtures: every Command fixture is accepted or
// rejected as labelled, and every message the Node writes equals its fixture (CONSTRAINTS "Contract").
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <string>
#include <ArduinoJson.h>
#include <unity.h>
#include "protocol.h"

using namespace gh;

void setUp() {}
void tearDown() {}

namespace {

std::string readFile(const char* name) {
  std::string path = std::string(FIXTURES_DIR) + "/" + name;
  FILE* f = fopen(path.c_str(), "rb");
  if (!f) {
    TEST_FAIL_MESSAGE(("cannot open " + path).c_str());
    return "";
  }
  std::string s;
  char buf[512];
  size_t n;
  while ((n = fread(buf, 1, sizeof buf, f)) > 0) s.append(buf, n);
  fclose(f);
  return s;
}

JsonDocument fixtures(const char* name) {
  JsonDocument doc;
  std::string text = readFile(name);
  TEST_ASSERT_FALSE_MESSAGE(deserializeJson(doc, text), name);
  return doc;
}

std::string text(JsonVariantConst v) {
  std::string s;
  serializeJson(v, s);
  return s;
}

ParsedCommand parse(JsonVariantConst v) {
  std::string s = text(v);
  return parseCommand(s.c_str(), s.size());
}

// Deep equality where numbers compare by value (61.0 == 61).
bool same(JsonVariantConst a, JsonVariantConst b, std::string& where) {
  if (a.isNull() || b.isNull()) return a.isNull() && b.isNull();
  if (a.is<bool>() || b.is<bool>()) return a.is<bool>() && b.is<bool>() && a.as<bool>() == b.as<bool>();
  if (a.is<double>() || b.is<double>()) return a.is<double>() && b.is<double>() && fabs(a.as<double>() - b.as<double>()) < 1e-6;
  if (a.is<const char*>() || b.is<const char*>()) return a.is<const char*>() && b.is<const char*>() && strcmp(a.as<const char*>(), b.as<const char*>()) == 0;
  if (a.is<JsonArrayConst>()) {
    JsonArrayConst x = a.as<JsonArrayConst>(), y = b.as<JsonArrayConst>();
    if (!b.is<JsonArrayConst>() || x.size() != y.size()) return false;
    for (size_t i = 0; i < x.size(); i++)
      if (!same(x[i], y[i], where)) return false;
    return true;
  }
  JsonObjectConst x = a.as<JsonObjectConst>(), y = b.as<JsonObjectConst>();
  if (!b.is<JsonObjectConst>() || x.size() != y.size()) {
    where = "keys differ: " + text(a) + " vs " + text(b);
    return false;
  }
  for (JsonPairConst kv : x) {
    if (!y[kv.key()].is<JsonVariantConst>()) {
      where = std::string("missing key ") + kv.key().c_str();
      return false;
    }
    if (!same(kv.value(), y[kv.key()], where)) {
      if (where.empty()) where = std::string("at ") + kv.key().c_str();
      return false;
    }
  }
  return true;
}

void assertEqualsFixture(const char* written, size_t len, JsonVariantConst fixture) {
  TEST_ASSERT_GREATER_THAN_MESSAGE(0, len, "writer ran out of space");
  JsonDocument got;
  TEST_ASSERT_FALSE(deserializeJson(got, written, len));
  std::string where;
  if (!same(got.as<JsonVariantConst>(), fixture, where)) {
    std::string msg = "written: " + std::string(written, len) + " | expected: " + text(fixture) + " | " + where;
    TEST_FAIL_MESSAGE(msg.c_str());
  }
}

// The Actuators of the fixtures: pump running at 60 % for MANUAL, light off.
ActuatorsView fixtureActuators() {
  ActuatorsView a;
  a.pump.power = 60;
  a.pump.isOn = true;
  a.pump.source = Source::MANUAL;
  a.pump.state = PumpState::RUNNING;
  a.pump.runRemainingMs = 9400;
  return a;
}

LiveReport fixtureLive() {
  LiveReport r;
  r.bootId = "a1b2c3d4";
  r.seq = 1042;
  r.ageMs = 120;
  r.uptimeMs = 5200123;
  r.reportPeriodS = 5;
  r.rssi = -61;
  r.sample.hasValues = true;
  r.sample.temperature = 27.5f;
  r.sample.humidity = 61.0f;
  r.sample.error = SensorError::NONE;
  r.sampleAgeMs = 800;
  r.actuators = fixtureActuators();
  r.maxLoopMs = 12;
  r.freeHeap = 152340;
  return r;
}

char out[1536];

}  // namespace

// ---- Commands in ----

static void every_valid_command_fixture_is_accepted() {
  JsonDocument f = fixtures("cmd.json");
  for (JsonPairConst kv : f["valid"].as<JsonObjectConst>()) {
    ParsedCommand p = parse(kv.value());
    TEST_ASSERT_TRUE_MESSAGE(p.hasCmdId, kv.key().c_str());
    TEST_ASSERT_EQUAL_MESSAGE(Reason::NONE, p.error, kv.key().c_str());
  }
}

static void every_invalid_command_fixture_is_rejected_with_its_reason() {
  JsonDocument f = fixtures("cmd.json");
  struct { const char* name; Reason reason; } expected[] = {
      {"rule-on-without-lease", Reason::LEASE_REQUIRED},
      {"manual-on-without-lease", Reason::LEASE_REQUIRED},
      {"power-over-100", Reason::INVALID_VALUE},
      {"report-period-too-fast", Reason::INVALID_VALUE},
      {"unknown-actuator", Reason::UNKNOWN_ACTUATOR},
  };
  JsonObjectConst invalid = f["invalid"].as<JsonObjectConst>();
  TEST_ASSERT_EQUAL_MESSAGE(sizeof expected / sizeof expected[0], invalid.size(), "a new invalid fixture needs its reason here");
  for (auto& e : expected) {
    ParsedCommand p = parse(invalid[e.name]);
    TEST_ASSERT_TRUE_MESSAGE(p.hasCmdId, e.name);
    TEST_ASSERT_EQUAL_MESSAGE(e.reason, p.error, e.name);
  }
}

static void command_fields_are_read() {
  JsonDocument f = fixtures("cmd.json");
  ParsedCommand light = parse(f["valid"]["schedule-light"]);
  TEST_ASSERT_EQUAL_STRING("6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b", light.cmd.cmdId);
  TEST_ASSERT_EQUAL(CmdType::SET_ACTUATOR, light.cmd.type);
  TEST_ASSERT_EQUAL(Actuator::LIGHT, light.cmd.actuator);
  TEST_ASSERT_EQUAL_UINT8(80, light.cmd.power);
  TEST_ASSERT_EQUAL(Source::SCHEDULE, light.cmd.source);
  TEST_ASSERT_EQUAL_UINT16(90, light.cmd.leaseS);
  TEST_ASSERT_TRUE(light.cmd.expiresAt == 1766050000000LL);
  TEST_ASSERT_FALSE(light.cmd.quiet);
  TEST_ASSERT_TRUE(parse(f["valid"]["quiet-rule-light"]).cmd.quiet);
  TEST_ASSERT_FALSE(light.cmd.renew);
  TEST_ASSERT_TRUE(parse(f["valid"]["renewal-manual-pump"]).cmd.renew);

  ParsedCommand config = parse(f["valid"]["config"]);
  TEST_ASSERT_EQUAL(CmdType::SET_CONFIG, config.cmd.type);
  TEST_ASSERT_TRUE(config.cmd.hasRunLimitS);
  TEST_ASSERT_EQUAL_UINT16(15, config.cmd.config.runLimitS);
  TEST_ASSERT_TRUE(config.cmd.hasReportPeriodS);
  TEST_ASSERT_FALSE(config.cmd.hasCooldownS);

  TEST_ASSERT_EQUAL(CmdType::STOP_ALL, parse(f["valid"]["stop-all"]).cmd.type);
  TEST_ASSERT_EQUAL(CmdType::LOCATE, parse(f["valid"]["locate"]).cmd.type);
}

static void messages_without_a_usable_cmd_id_cannot_be_acknowledged() {
  const char* cases[] = {
      "not json",
      "[1,2]",
      "{\"v\":1,\"type\":\"LOCATE\",\"expiresAt\":1}",
      "{\"v\":1,\"cmdId\":\"\",\"type\":\"LOCATE\",\"expiresAt\":1}",
      "{\"v\":1,\"cmdId\":42,\"type\":\"LOCATE\",\"expiresAt\":1}",
  };
  for (const char* c : cases) TEST_ASSERT_FALSE_MESSAGE(parseCommand(c, strlen(c)).hasCmdId, c);
  std::string longId = "{\"v\":1,\"cmdId\":\"" + std::string(65, 'a') + "\",\"type\":\"LOCATE\",\"expiresAt\":1}";
  TEST_ASSERT_FALSE(parseCommand(longId.c_str(), longId.size()).hasCmdId);
}

static void broken_envelopes_and_types_have_their_reasons() {
  struct { const char* json; Reason reason; } cases[] = {
      {"{\"v\":2,\"cmdId\":\"a\",\"type\":\"LOCATE\",\"expiresAt\":1}", Reason::MALFORMED},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"LOCATE\"}", Reason::MALFORMED},
      {"{\"v\":1,\"cmdId\":\"a\",\"expiresAt\":1}", Reason::MALFORMED},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"REBOOT\",\"expiresAt\":1}", Reason::UNKNOWN_COMMAND},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"source\":\"MANUAL\",\"expiresAt\":1}", Reason::MALFORMED},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":60.5,\"source\":\"MANUAL\",\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":-1,\"source\":\"MANUAL\",\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":60,\"source\":\"BOSS\",\"expiresAt\":1}", Reason::MALFORMED},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":60,\"source\":\"RULE\",\"leaseS\":5,\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":60,\"source\":\"RULE\",\"leaseS\":3616,\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"STOP_ALL\",\"expiresAt\":1}", Reason::MALFORMED},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_CONFIG\",\"cooldownS\":121,\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_CONFIG\",\"cooldownS\":0,\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_CONFIG\",\"runLimitS\":601,\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_CONFIG\",\"runLimitS\":600,\"cooldownS\":1,\"expiresAt\":1}", Reason::NONE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":0,\"source\":\"RULE\",\"quiet\":\"yes\",\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":70,\"source\":\"MANUAL\",\"leaseS\":25,\"renew\":1,\"expiresAt\":1}", Reason::INVALID_VALUE},
      {"{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_CONFIG\",\"chimesEnabled\":\"yes\",\"expiresAt\":1}", Reason::INVALID_VALUE},
  };
  for (auto& c : cases) {
    ParsedCommand p = parseCommand(c.json, strlen(c.json));
    TEST_ASSERT_TRUE_MESSAGE(p.hasCmdId, c.json);
    TEST_ASSERT_EQUAL_MESSAGE(c.reason, p.error, c.json);
  }
}

static void an_automatic_off_needs_no_lease() {
  const char* j = "{\"v\":1,\"cmdId\":\"a\",\"type\":\"SET_ACTUATOR\",\"actuator\":\"pump\",\"power\":0,\"source\":\"RULE\",\"expiresAt\":1}";
  TEST_ASSERT_EQUAL(Reason::NONE, parseCommand(j, strlen(j)).error);
}

// ---- Messages out ----

static void live_telemetry_equals_its_fixture() {
  JsonDocument f = fixtures("telemetry.json");
  LiveReport r = fixtureLive();
  assertEqualsFixture(out, writeTelemetry(out, sizeof out, r), f["valid"]["live"]);
}

static void telemetry_with_a_sensor_error_has_null_values() {
  JsonDocument f = fixtures("telemetry.json");
  LiveReport r = fixtureLive();
  r.sample.hasValues = false;
  r.sample.error = SensorError::SENSOR_ERROR;
  assertEqualsFixture(out, writeTelemetry(out, sizeof out, r), f["valid"]["sensor-error"]);
}

static void telemetry_out_of_range_keeps_the_value() {
  JsonDocument f = fixtures("telemetry.json");
  LiveReport r = fixtureLive();
  r.sample.temperature = 72.0f;
  r.sample.error = SensorError::OUT_OF_RANGE;
  assertEqualsFixture(out, writeTelemetry(out, sizeof out, r), f["valid"]["out-of-range-keeps-value"]);
}

static void telemetry_carries_rain_and_alerts_when_known() {
  LiveReport r = fixtureLive();
  r.sample.wetPercent = 85;
  r.sensorFault = true;
  r.pumpFault = true;
  size_t n = writeTelemetry(out, sizeof out, r);
  JsonDocument got;
  TEST_ASSERT_FALSE(deserializeJson(got, out, n));
  TEST_ASSERT_EQUAL(85, got["sensor"]["rain"]["wetPercent"].as<int>());
  TEST_ASSERT_EQUAL_STRING("SENSOR_FAULT", got["alerts"][0]);
  TEST_ASSERT_EQUAL_STRING("PUMP_FAULT", got["alerts"][1]);
}

static void temperatures_are_written_with_one_decimal() {
  LiveReport r = fixtureLive();
  r.sample.temperature = 23.4f;  // not exact in binary
  size_t n = writeTelemetry(out, sizeof out, r);
  TEST_ASSERT_NOT_NULL(strstr(std::string(out, n).c_str(), "\"temperature\":23.4,"));
}

static void replay_equals_its_fixture() {
  JsonDocument f = fixtures("telemetry.json");
  ReplayReport r;
  r.bootId = "a1b2c3d4";
  r.seq = 4;
  r.ageMs = 40000;
  r.sample.hasValues = true;
  r.sample.temperature = 28.0f;
  r.sample.humidity = 60.0f;
  r.sample.error = SensorError::NONE;
  r.sample.wetPercent = 10;  // a replay never carries rain
  assertEqualsFixture(out, writeReplay(out, sizeof out, r), f["valid"]["replay"]);
}

static void acks_equal_their_fixtures() {
  JsonDocument f = fixtures("ack.json");
  const char* id = "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
  assertEqualsFixture(out, writeAck(out, sizeof out, id, Ack{}, fixtureActuators()), f["valid"]["applied"]);
  Ack cooldown{AckStatus::REJECTED, Reason::COOLDOWN, 7200};
  assertEqualsFixture(out, writeAck(out, sizeof out, id, cooldown, fixtureActuators()), f["valid"]["cooldown"]);
}

static void event_equals_its_fixture() {
  JsonDocument f = fixtures("event.json");
  NodeEvent e;
  e.level = Level::WARN;
  e.code = "PUMP_RUN_LIMIT";
  strcpy(e.message, "pump stopped after 15 s");
  e.hasActuator = true;
  e.actuator = Actuator::PUMP;
  e.withActuators = true;
  ActuatorsView a = fixtureActuators();
  assertEqualsFixture(out, writeEvent(out, sizeof out, "a1b2c3d4", e, 0, &a), f["valid"]["run-limit"]);
}

static void statuses_equal_their_fixtures() {
  JsonDocument f = fixtures("status.json");
  assertEqualsFixture(out, writeStatusOnline(out, sizeof out, "a1b2c3d4", "1.0.0", "172.20.10.4"), f["valid"]["online"]);
  assertEqualsFixture(out, writeStatusOffline(out, sizeof out), f["valid"]["last-will"]);
}

static void a_writer_that_runs_out_of_space_returns_zero() {
  char tiny[16];
  TEST_ASSERT_EQUAL_UINT32(0, writeTelemetry(tiny, sizeof tiny, fixtureLive()));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(every_valid_command_fixture_is_accepted);
  RUN_TEST(every_invalid_command_fixture_is_rejected_with_its_reason);
  RUN_TEST(command_fields_are_read);
  RUN_TEST(messages_without_a_usable_cmd_id_cannot_be_acknowledged);
  RUN_TEST(broken_envelopes_and_types_have_their_reasons);
  RUN_TEST(an_automatic_off_needs_no_lease);
  RUN_TEST(live_telemetry_equals_its_fixture);
  RUN_TEST(telemetry_with_a_sensor_error_has_null_values);
  RUN_TEST(telemetry_out_of_range_keeps_the_value);
  RUN_TEST(telemetry_carries_rain_and_alerts_when_known);
  RUN_TEST(temperatures_are_written_with_one_decimal);
  RUN_TEST(replay_equals_its_fixture);
  RUN_TEST(acks_equal_their_fixtures);
  RUN_TEST(event_equals_its_fixture);
  RUN_TEST(statuses_equal_their_fixtures);
  RUN_TEST(a_writer_that_runs_out_of_space_returns_zero);
  return UNITY_END();
}
