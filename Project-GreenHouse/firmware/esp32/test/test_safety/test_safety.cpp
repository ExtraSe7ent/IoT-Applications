// Safety: every promise of CONTRACT §2.3, §2.4 and §2.6 that the Node keeps on its own.
#include <stdio.h>
#include <string.h>
#include <unity.h>
#include "safety.h"

using namespace gh;

void setUp() {}
void tearDown() {}

namespace {
int nextId = 0;

ParsedCommand cmd(CmdType type) {
  ParsedCommand p;
  p.hasCmdId = true;
  snprintf(p.cmd.cmdId, sizeof p.cmd.cmdId, "cmd-%d", ++nextId);
  p.cmd.type = type;
  p.cmd.expiresAt = 2000000000000LL;
  return p;
}
ParsedCommand set(Actuator a, uint8_t power, Source src = Source::MANUAL, uint16_t leaseS = 0) {
  ParsedCommand p = cmd(CmdType::SET_ACTUATOR);
  p.cmd.actuator = a;
  p.cmd.power = power;
  p.cmd.source = src;
  p.cmd.leaseS = leaseS;
  return p;
}
const bool VALID = true, INVALID = false;

// Drain events and say whether `code` was among them.
bool hadEvent(Safety& s, const char* code) {
  bool found = false;
  NodeEvent e;
  while (s.popEvent(e)) found = found || strcmp(e.code, code) == 0;
  return found;
}
}  // namespace

// ---- Pump start and power ----

static void manual_start_runs_the_pump_after_a_kick_at_full_power() {
  Safety s;
  Ack a = s.handle(set(Actuator::PUMP, 70), 1000, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, a.status);
  TEST_ASSERT_EQUAL_UINT8(100, s.pumpOutput(1000));
  TEST_ASSERT_EQUAL_UINT8(100, s.pumpOutput(1299));
  TEST_ASSERT_EQUAL_UINT8(70, s.pumpOutput(1300));
  ActuatorsView v = s.view(1300);
  TEST_ASSERT_TRUE(v.pump.isOn);
  TEST_ASSERT_EQUAL(PumpState::RUNNING, v.pump.state);
  TEST_ASSERT_EQUAL(Source::MANUAL, v.pump.source);
  TEST_ASSERT_EQUAL_UINT8(70, v.pump.power);
  TEST_ASSERT_EQUAL_INT32(-1, v.pump.leaseRemainingMs);
}

static void power_below_the_minimum_is_raised_to_it() {
  Safety s;
  s.handle(set(Actuator::PUMP, 30), 0, 0, VALID);
  TEST_ASSERT_EQUAL_UINT8(60, s.view(500).pump.power);
  TEST_ASSERT_EQUAL_UINT8(60, s.pumpOutput(500));
}

static void pump_start_is_refused_without_a_valid_reading() {
  Safety s;
  Ack a = s.handle(set(Actuator::PUMP, 80), 0, 0, INVALID);
  TEST_ASSERT_EQUAL(AckStatus::REJECTED, a.status);
  TEST_ASSERT_EQUAL(Reason::SENSOR_INVALID, a.reason);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(0));
}

static void new_power_while_running_keeps_the_run_limit_clock() {
  Safety s;  // run limit 15 s
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 0, 0, VALID);
  s.handle(set(Actuator::PUMP, 90, Source::RULE, 30), 10000, 0, VALID);
  TEST_ASSERT_EQUAL_UINT8(90, s.pumpOutput(10000));  // no second kick needed, already turning
  TEST_ASSERT_EQUAL_UINT32(5000, s.view(10000).pump.runRemainingMs);
  s.tick(15000, VALID);
  TEST_ASSERT_EQUAL(PumpState::STOPPED, s.view(15000).pump.state);
}

// ---- Run Limit and Cooldown ----

static void run_limit_stops_the_pump_then_cooldown_refuses_an_automatic_restart() {
  Safety s;  // 15 s run, 10 s cooldown
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 0, 0, VALID);
  s.tick(14999, VALID);
  TEST_ASSERT_EQUAL_UINT8(60, s.pumpOutput(14999));
  s.tick(15000, VALID);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(15000));
  TEST_ASSERT_TRUE(hadEvent(s, "PUMP_RUN_LIMIT"));
  Ack a = s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 18000, 0, VALID);
  TEST_ASSERT_EQUAL(Reason::COOLDOWN, a.reason);
  TEST_ASSERT_EQUAL_INT32(7000, a.remainingMs);
  TEST_ASSERT_EQUAL_UINT32(7000, s.view(18000).pump.cooldownRemainingMs);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 60, Source::SCHEDULE, 30), 25000, 0, VALID).status);
}

static void turning_the_pump_off_also_starts_the_cooldown() {
  Safety s;
  s.handle(set(Actuator::PUMP, 60), 0, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 0), 2000, 0, VALID).status);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(2000));
  TEST_ASSERT_EQUAL(Reason::COOLDOWN, s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 3000, 0, VALID).reason);
}

static void a_finished_cooldown_never_comes_back_after_millis_wraps_past_24_days() {
  Safety s;  // 10 s cooldown
  s.handle(set(Actuator::PUMP, 60), 0, 0, VALID);
  s.handle(set(Actuator::PUMP, 0), 2000, 0, VALID);
  s.tick(12000, VALID);  // the loop ticks all the time: the cooldown ends here
  const uint32_t later = 12000u + 0x80000000u + 1000u;  // 24.8 days on, nothing started the pump
  s.tick(later, VALID);
  TEST_ASSERT_EQUAL_UINT32(0, s.view(later).pump.cooldownRemainingMs);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), later, 0, VALID).status);
}

static void a_person_restarts_the_pump_at_once_without_waiting_for_the_cooldown() {
  Safety s;  // 15 s run, 10 s cooldown
  s.handle(set(Actuator::PUMP, 60), 0, 0, VALID);
  s.handle(set(Actuator::PUMP, 0), 2000, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 70), 2500, 0, VALID).status);
  TEST_ASSERT_EQUAL(PumpState::RUNNING, s.view(2500).pump.state);
  TEST_ASSERT_EQUAL_UINT8(100, s.pumpOutput(2500));  // a fresh start kicks again
}

static void a_persons_pump_has_no_run_limit_and_runs_until_switched_off() {
  Safety s;  // run limit 15 s
  s.handle(set(Actuator::PUMP, 70), 0, 0, VALID);
  TEST_ASSERT_EQUAL_UINT32(0, s.view(0).pump.runRemainingMs);
  s.tick(600000, VALID);
  TEST_ASSERT_EQUAL(PumpState::RUNNING, s.view(600000).pump.state);
  TEST_ASSERT_FALSE(hadEvent(s, "PUMP_RUN_LIMIT"));
  s.handle(set(Actuator::PUMP, 0), 600001, 0, VALID);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(600001));
}

static void the_run_limit_can_be_ten_minutes_and_still_stops_the_pump() {
  Safety s;
  ParsedCommand c = cmd(CmdType::SET_CONFIG);
  c.cmd.hasRunLimitS = true;
  c.cmd.config.runLimitS = 600;
  c.cmd.hasCooldownS = true;
  c.cmd.config.cooldownS = 1;
  s.handle(c, 0, 0, VALID);
  TEST_ASSERT_EQUAL_UINT16(600, s.settings().runLimitS);
  TEST_ASSERT_EQUAL_UINT8(1, s.settings().cooldownS);
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 3600), 0, 0, VALID);
  s.tick(599999, VALID);
  TEST_ASSERT_EQUAL(PumpState::RUNNING, s.view(599999).pump.state);
  TEST_ASSERT_EQUAL_UINT32(1, s.view(599999).pump.runRemainingMs);
  s.tick(600000, VALID);
  TEST_ASSERT_EQUAL(PumpState::STOPPED, s.view(600000).pump.state);
  TEST_ASSERT_EQUAL(Reason::COOLDOWN, s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 600500, 0, VALID).reason);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 601000, 0, VALID).status);
}

static void settings_out_of_range_go_back_to_their_defaults() {
  Settings bad;
  bad.runLimitS = 601;
  bad.cooldownS = 0;
  const Settings s = sanitized(bad);
  TEST_ASSERT_EQUAL_UINT16(15, s.runLimitS);
  TEST_ASSERT_EQUAL_UINT8(10, s.cooldownS);
  Settings edge;
  edge.runLimitS = 600;
  edge.cooldownS = 1;
  TEST_ASSERT_EQUAL_UINT16(600, sanitized(edge).runLimitS);
  TEST_ASSERT_EQUAL_UINT8(1, sanitized(edge).cooldownS);
}

static void off_when_already_off_is_applied_and_changes_nothing() {
  Safety s;
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 0), 0, 0, VALID).status);
  TEST_ASSERT_EQUAL_UINT32(0, s.view(0).pump.cooldownRemainingMs);
  TEST_ASSERT_FALSE(hadEvent(s, "ACTUATOR_CHANGED"));
}

// ---- FAULT ----

static void invalid_reading_while_running_is_a_fault_that_wins_over_commands() {
  Safety s;
  s.handle(set(Actuator::PUMP, 60), 0, 0, VALID);
  s.tick(1000, INVALID);
  ActuatorsView v = s.view(1000);
  TEST_ASSERT_EQUAL(PumpState::FAULT, v.pump.state);
  TEST_ASSERT_EQUAL(Reason::SENSOR_INVALID, v.pump.faultReason);
  TEST_ASSERT_FALSE(v.pump.isOn);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(1000));
  TEST_ASSERT_TRUE(hadEvent(s, "PUMP_FAULT"));
  TEST_ASSERT_EQUAL(Reason::FAULT, s.handle(set(Actuator::PUMP, 60), 1500, 0, VALID).reason);
}

static void fault_clears_three_seconds_after_the_cause_then_cools_down() {
  Safety s;
  s.handle(set(Actuator::PUMP, 60), 0, 0, VALID);
  s.tick(1000, INVALID);
  s.tick(2000, VALID);   // cause cleared at 2000
  s.tick(3000, INVALID); // back again: the 3 s start over
  s.tick(4000, VALID);
  s.tick(6999, VALID);
  TEST_ASSERT_EQUAL(PumpState::FAULT, s.view(6999).pump.state);
  s.tick(7000, VALID);
  TEST_ASSERT_EQUAL(PumpState::STOPPED, s.view(7000).pump.state);
  TEST_ASSERT_EQUAL_UINT32(10000, s.view(7000).pump.cooldownRemainingMs);
  TEST_ASSERT_TRUE(hadEvent(s, "PUMP_FAULT_CLEARED"));
}

static void stop_all_is_applied_even_in_fault() {
  Safety s;
  s.handle(set(Actuator::PUMP, 60), 0, 0, VALID);
  s.handle(set(Actuator::LIGHT, 50), 0, 0, VALID);
  s.tick(1000, INVALID);
  ParsedCommand stop = cmd(CmdType::STOP_ALL);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(stop, 1100, 0, INVALID).status);
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  TEST_ASSERT_EQUAL(PumpState::FAULT, s.view(1100).pump.state);
}

// ---- Leases ----

static void automatic_on_ends_when_its_lease_is_not_renewed() {
  Safety s;
  s.handle(set(Actuator::LIGHT, 80, Source::SCHEDULE, 90), 0, 0, VALID);
  TEST_ASSERT_EQUAL_INT32(90000, s.view(0).light.leaseRemainingMs);
  s.handle(set(Actuator::LIGHT, 80, Source::SCHEDULE, 90), 30000, 0, VALID);  // renewal
  s.tick(119999, VALID);
  TEST_ASSERT_EQUAL_UINT8(80, s.lightOutput());
  s.tick(120000, VALID);
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  TEST_ASSERT_TRUE(hadEvent(s, "LEASE_EXPIRED"));
}

static void renewing_the_pump_lease_never_restarts_its_run_limit() {
  Safety s;
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 0, 0, VALID);
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 10000, 0, VALID);
  s.tick(15000, VALID);
  TEST_ASSERT_EQUAL(PumpState::STOPPED, s.view(15000).pump.state);
  TEST_ASSERT_TRUE(hadEvent(s, "PUMP_RUN_LIMIT"));
}

static void a_manual_command_without_a_lease_has_none() {
  Safety s;
  s.handle(set(Actuator::LIGHT, 40, Source::RULE, 30), 0, 0, VALID);
  s.handle(set(Actuator::LIGHT, 60), 1000, 0, VALID);
  TEST_ASSERT_EQUAL_INT32(-1, s.view(1000).light.leaseRemainingMs);
  s.tick(60000, VALID);
  TEST_ASSERT_EQUAL_UINT8(60, s.lightOutput());
}

static ParsedCommand renewal(Actuator a, uint8_t power, Source src, uint16_t leaseS) {
  ParsedCommand p = set(a, power, src, leaseS);
  p.cmd.renew = true;
  return p;
}

static void a_renewal_never_switches_on_a_device_whose_lease_already_ended() {
  Safety s;
  s.handle(set(Actuator::PUMP, 70, Source::MANUAL, 25), 0, 0, VALID);
  s.handle(set(Actuator::LIGHT, 50, Source::MANUAL, 25), 0, 0, VALID);
  s.tick(25000, VALID);  // the server froze: both Leases ran out
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(25000));
  Ack p = s.handle(renewal(Actuator::PUMP, 70, Source::MANUAL, 25), 26000, 0, VALID);
  Ack l = s.handle(renewal(Actuator::LIGHT, 50, Source::MANUAL, 25), 26000, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::REJECTED, p.status);
  TEST_ASSERT_EQUAL(Reason::LEASE_ENDED, p.reason);
  TEST_ASSERT_EQUAL(Reason::LEASE_ENDED, l.reason);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(26000));
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  // a person's own "on" still works at once
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(set(Actuator::PUMP, 70, Source::MANUAL, 25), 27000, 0, VALID).status);
}

static void a_renewal_while_on_extends_the_lease_and_changes_nothing_else() {
  Safety s;
  s.handle(set(Actuator::PUMP, 70, Source::MANUAL, 25), 0, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(renewal(Actuator::PUMP, 70, Source::MANUAL, 25), 10000, 0, VALID).status);
  TEST_ASSERT_EQUAL_INT32(25000, s.view(10000).pump.leaseRemainingMs);
  TEST_ASSERT_FALSE(hadEvent(s, "PUMP_FAULT"));
}

static void a_persons_on_ends_when_the_server_stops_renewing_it() {
  Safety s;
  s.handle(set(Actuator::PUMP, 70, Source::MANUAL, 20), 0, 0, VALID);
  s.handle(set(Actuator::LIGHT, 50, Source::MANUAL, 20), 0, 0, VALID);
  TEST_ASSERT_EQUAL_INT32(20000, s.view(0).pump.leaseRemainingMs);
  s.handle(set(Actuator::PUMP, 70, Source::MANUAL, 20), 15000, 0, VALID);  // renewal
  s.handle(set(Actuator::LIGHT, 50, Source::MANUAL, 20), 15000, 0, VALID);
  s.tick(34999, VALID);
  TEST_ASSERT_EQUAL_UINT8(70, s.pumpOutput(34999));
  TEST_ASSERT_EQUAL_UINT8(50, s.lightOutput());
  s.tick(35000, VALID);
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(35000));
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  TEST_ASSERT_TRUE(hadEvent(s, "LEASE_EXPIRED"));
}

// ---- Lost connection ----

const bool UP = true, DOWN = false;

static void failsafe_switches_off_automatic_outputs_after_30_s_without_the_broker() {
  Safety s;
  s.tick(0, VALID, UP);
  s.handle(set(Actuator::LIGHT, 70, Source::SCHEDULE, 300), 0, 0, VALID);
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 300), 0, 0, VALID);
  s.tick(1000, VALID, DOWN);
  s.tick(30999, VALID, DOWN);
  TEST_ASSERT_FALSE(s.isFailsafe());
  s.tick(31000, VALID, DOWN);
  TEST_ASSERT_TRUE(s.isFailsafe());
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  TEST_ASSERT_TRUE(hadEvent(s, "FAILSAFE_ENTERED"));
  s.tick(40000, VALID, UP);
  TEST_ASSERT_FALSE(s.isFailsafe());
  TEST_ASSERT_TRUE(hadEvent(s, "FAILSAFE_CLEARED"));
}

static void failsafe_leaves_a_persons_outputs_to_their_lease() {
  Safety s;
  s.tick(0, VALID, UP);
  s.handle(set(Actuator::LIGHT, 50, Source::MANUAL, 90), 0, 0, VALID);
  s.handle(set(Actuator::PUMP, 60, Source::MANUAL, 90), 0, 0, VALID);
  s.tick(1, VALID, DOWN);
  s.tick(31001, VALID, DOWN);
  TEST_ASSERT_TRUE(s.isFailsafe());
  TEST_ASSERT_EQUAL_UINT8(50, s.lightOutput());
  TEST_ASSERT_EQUAL_UINT8(60, s.pumpOutput(31001));
  s.tick(90000, VALID, DOWN);
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  TEST_ASSERT_EQUAL_UINT8(0, s.pumpOutput(90000));
}

static void with_the_broker_up_but_no_renewals_an_automatic_output_ends_with_its_lease() {
  // The server died, the broker did not: the Node cannot tell, so the Lease (check period + 15 s) switches it off.
  Safety s;
  s.tick(0, VALID, UP);
  s.handle(set(Actuator::LIGHT, 70, Source::SCHEDULE, 105), 0, 0, VALID);
  s.tick(104999, VALID, UP);
  TEST_ASSERT_EQUAL_UINT8(70, s.lightOutput());
  s.tick(105000, VALID, UP);
  TEST_ASSERT_EQUAL_UINT8(0, s.lightOutput());
  TEST_ASSERT_TRUE(hadEvent(s, "LEASE_EXPIRED"));
  TEST_ASSERT_FALSE(s.isFailsafe());
}

static void a_repeated_cmd_id_is_a_duplicate_and_restarts_nothing() {
  Safety s;
  ParsedCommand on = set(Actuator::PUMP, 60, Source::RULE, 30);
  s.handle(on, 0, 0, VALID);
  Ack again = s.handle(on, 5000, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::DUPLICATE, again.status);
  TEST_ASSERT_EQUAL_UINT32(10000, s.view(5000).pump.runRemainingMs);
}

static void only_the_last_32_cmd_ids_are_remembered() {
  Safety s;
  ParsedCommand first = set(Actuator::LIGHT, 10);
  s.handle(first, 0, 0, VALID);
  for (int i = 0; i < 31; i++) s.handle(set(Actuator::LIGHT, 20), 0, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::DUPLICATE, s.handle(first, 0, 0, VALID).status);
  s.handle(set(Actuator::LIGHT, 20), 0, 0, VALID);  // 33rd distinct id pushes the first out
  s.handle(set(Actuator::LIGHT, 20), 0, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(first, 0, 0, VALID).status);
}

static void a_command_past_its_expiry_is_refused_once_the_clock_is_synced() {
  Safety s;
  ParsedCommand c = set(Actuator::LIGHT, 50);
  c.cmd.expiresAt = 1000000;
  TEST_ASSERT_EQUAL(Reason::EXPIRED, s.handle(c, 0, 1000001, VALID).reason);
  ParsedCommand d = set(Actuator::LIGHT, 50);
  d.cmd.expiresAt = 1000000;
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(d, 0, 0, VALID).status);  // clock unknown: no check
}

static void a_parse_error_is_rejected_with_its_reason() {
  Safety s;
  ParsedCommand p = cmd(CmdType::SET_ACTUATOR);
  p.error = Reason::LEASE_REQUIRED;
  Ack a = s.handle(p, 0, 0, VALID);
  TEST_ASSERT_EQUAL(AckStatus::REJECTED, a.status);
  TEST_ASSERT_EQUAL(Reason::LEASE_REQUIRED, a.reason);
}

static void set_config_changes_and_reports_the_settings() {
  Safety s;
  ParsedCommand c = cmd(CmdType::SET_CONFIG);
  c.cmd.hasRunLimitS = true;
  c.cmd.config.runLimitS = 5;
  c.cmd.hasChimesEnabled = true;
  c.cmd.config.chimesEnabled = false;
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(c, 0, 0, VALID).status);
  TEST_ASSERT_EQUAL_UINT16(5, s.settings().runLimitS);
  TEST_ASSERT_FALSE(s.settings().chimesEnabled);
  TEST_ASSERT_EQUAL_UINT8(10, s.settings().cooldownS);  // untouched
  TEST_ASSERT_TRUE(s.takeSettingsChanged());
  TEST_ASSERT_FALSE(s.takeSettingsChanged());
  TEST_ASSERT_TRUE(hadEvent(s, "SETTINGS_CHANGED"));
}

static void a_lower_run_limit_applies_to_a_running_pump() {
  Safety s;
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), 0, 0, VALID);
  ParsedCommand c = cmd(CmdType::SET_CONFIG);
  c.cmd.hasRunLimitS = true;
  c.cmd.config.runLimitS = 5;
  s.handle(c, 2000, 0, VALID);
  s.tick(5000, VALID);
  TEST_ASSERT_EQUAL(PumpState::STOPPED, s.view(5000).pump.state);
}

static void locate_is_applied_and_asks_for_the_tune_once() {
  Safety s;
  TEST_ASSERT_EQUAL(AckStatus::APPLIED, s.handle(cmd(CmdType::LOCATE), 0, 0, VALID).status);
  TEST_ASSERT_TRUE(s.takeLocate());
  TEST_ASSERT_FALSE(s.takeLocate());
}

static void switching_on_or_off_raises_an_event_with_the_actuators() {
  Safety s;
  s.handle(set(Actuator::LIGHT, 50, Source::SCHEDULE, 90), 0, 0, VALID);
  NodeEvent e;
  TEST_ASSERT_TRUE(s.popEvent(e));
  TEST_ASSERT_EQUAL_STRING("ACTUATOR_CHANGED", e.code);
  TEST_ASSERT_TRUE(e.withActuators);
  TEST_ASSERT_EQUAL(Actuator::LIGHT, e.actuator);
  s.handle(set(Actuator::LIGHT, 60, Source::SCHEDULE, 90), 100, 0, VALID);  // power only: no event
  TEST_ASSERT_FALSE(s.popEvent(e));
}

static void a_quiet_command_marks_its_on_and_off_events() {
  Safety s;
  ParsedCommand on = set(Actuator::PUMP, 60, Source::RULE, 30);
  on.cmd.quiet = true;
  s.handle(on, 0, 0, VALID);
  NodeEvent e;
  TEST_ASSERT_TRUE(s.popEvent(e));
  TEST_ASSERT_EQUAL_STRING("ACTUATOR_CHANGED", e.code);
  TEST_ASSERT_TRUE(e.quiet);
  ParsedCommand off = set(Actuator::PUMP, 0, Source::RULE);
  off.cmd.quiet = true;
  s.handle(off, 5000, 0, VALID);
  TEST_ASSERT_TRUE(s.popEvent(e));
  TEST_ASSERT_TRUE(e.quiet);
  s.handle(set(Actuator::LIGHT, 40), 6000, 0, VALID);  // a person: always heard
  TEST_ASSERT_TRUE(s.popEvent(e));
  TEST_ASSERT_FALSE(e.quiet);
}

static void millis_wrap_around_does_not_break_the_timers() {
  Safety s;
  const uint32_t start = 0xFFFFF000u;  // 4 s before millis() wraps
  s.handle(set(Actuator::PUMP, 60, Source::RULE, 30), start, 0, VALID);
  s.tick(start + 14000u, VALID);
  TEST_ASSERT_EQUAL(PumpState::RUNNING, s.view(start + 14000u).pump.state);
  s.tick(start + 15000u, VALID);
  TEST_ASSERT_EQUAL(PumpState::STOPPED, s.view(start + 15000u).pump.state);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(manual_start_runs_the_pump_after_a_kick_at_full_power);
  RUN_TEST(power_below_the_minimum_is_raised_to_it);
  RUN_TEST(pump_start_is_refused_without_a_valid_reading);
  RUN_TEST(new_power_while_running_keeps_the_run_limit_clock);
  RUN_TEST(run_limit_stops_the_pump_then_cooldown_refuses_an_automatic_restart);
  RUN_TEST(turning_the_pump_off_also_starts_the_cooldown);
  RUN_TEST(a_finished_cooldown_never_comes_back_after_millis_wraps_past_24_days);
  RUN_TEST(a_person_restarts_the_pump_at_once_without_waiting_for_the_cooldown);
  RUN_TEST(the_run_limit_can_be_ten_minutes_and_still_stops_the_pump);
  RUN_TEST(settings_out_of_range_go_back_to_their_defaults);
  RUN_TEST(off_when_already_off_is_applied_and_changes_nothing);
  RUN_TEST(invalid_reading_while_running_is_a_fault_that_wins_over_commands);
  RUN_TEST(fault_clears_three_seconds_after_the_cause_then_cools_down);
  RUN_TEST(stop_all_is_applied_even_in_fault);
  RUN_TEST(automatic_on_ends_when_its_lease_is_not_renewed);
  RUN_TEST(renewing_the_pump_lease_never_restarts_its_run_limit);
  RUN_TEST(a_manual_command_without_a_lease_has_none);
  RUN_TEST(a_persons_on_ends_when_the_server_stops_renewing_it);
  RUN_TEST(a_renewal_never_switches_on_a_device_whose_lease_already_ended);
  RUN_TEST(a_renewal_while_on_extends_the_lease_and_changes_nothing_else);
  RUN_TEST(a_persons_pump_has_no_run_limit_and_runs_until_switched_off);
  RUN_TEST(failsafe_switches_off_automatic_outputs_after_30_s_without_the_broker);
  RUN_TEST(failsafe_leaves_a_persons_outputs_to_their_lease);
  RUN_TEST(with_the_broker_up_but_no_renewals_an_automatic_output_ends_with_its_lease);
  RUN_TEST(a_repeated_cmd_id_is_a_duplicate_and_restarts_nothing);
  RUN_TEST(only_the_last_32_cmd_ids_are_remembered);
  RUN_TEST(a_command_past_its_expiry_is_refused_once_the_clock_is_synced);
  RUN_TEST(a_parse_error_is_rejected_with_its_reason);
  RUN_TEST(set_config_changes_and_reports_the_settings);
  RUN_TEST(a_lower_run_limit_applies_to_a_running_pump);
  RUN_TEST(locate_is_applied_and_asks_for_the_tune_once);
  RUN_TEST(switching_on_or_off_raises_an_event_with_the_actuators);
  RUN_TEST(a_quiet_command_marks_its_on_and_off_events);
  RUN_TEST(millis_wrap_around_does_not_break_the_timers);
  return UNITY_END();
}
