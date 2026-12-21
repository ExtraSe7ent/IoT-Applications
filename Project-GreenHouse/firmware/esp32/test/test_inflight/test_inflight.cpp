// Readings handed to the MQTT client stay with the Node until the broker confirms them (PUBACK),
// so a link that dies before the Node notices loses nothing (CONTRACT §2.2, seen on the board 2026-12-21:
// seq 112–113 lost in the seconds before BROKER_LOST).
#include <unity.h>
#include "inflight.h"
#include "ring.h"

using namespace gh;

void setUp() {}
void tearDown() {}

using Kept = Ring<int, 5>;
using Sent = Inflight<int, 3>;

static void confirmed_readings_leave_and_the_rest_go_back_first_in_order() {
  Sent sent;
  Kept kept;
  sent.add(101, 0, 1);
  sent.add(102, 0, 2);
  sent.add(103, 0, 3);
  sent.confirm(101);
  kept.push(4);  // measured after the link went quiet
  sent.giveBack(kept);
  TEST_ASSERT_EQUAL(0, sent.size());
  TEST_ASSERT_EQUAL(3, kept.size());
  TEST_ASSERT_EQUAL(2, kept.front());
  kept.pop();
  TEST_ASSERT_EQUAL(3, kept.front());
  kept.pop();
  TEST_ASSERT_EQUAL(4, kept.front());
}

static void a_late_or_unknown_confirmation_changes_nothing_else() {
  Sent sent;
  Kept kept;
  sent.add(7, 0, 1);
  sent.add(8, 0, 2);
  sent.confirm(8);  // out of order
  sent.confirm(999);
  sent.confirm(8);
  TEST_ASSERT_EQUAL(1, sent.size());
  sent.giveBack(kept);
  TEST_ASSERT_EQUAL(1, kept.size());
  TEST_ASSERT_EQUAL(1, kept.front());
}

static void full_means_send_nothing_more() {
  Sent sent;
  TEST_ASSERT_FALSE(sent.full());
  sent.add(1, 0, 1);
  sent.add(2, 0, 2);
  sent.add(3, 0, 3);
  TEST_ASSERT_TRUE(sent.full());
  sent.confirm(2);
  TEST_ASSERT_FALSE(sent.full());
}

static void overdue_only_when_the_oldest_waits_too_long() {
  Sent sent;
  TEST_ASSERT_FALSE(sent.overdue(100000, 30000));
  sent.add(1, 1000, 1);
  sent.add(2, 20000, 2);
  TEST_ASSERT_FALSE(sent.overdue(31000, 30000));
  TEST_ASSERT_TRUE(sent.overdue(31001, 30000));
  sent.confirm(1);
  TEST_ASSERT_FALSE(sent.overdue(31001, 30000));
}

static void overdue_survives_the_millis_wrap() {
  Sent sent;
  sent.add(1, 0xFFFFF000u, 1);
  TEST_ASSERT_FALSE(sent.overdue(0x00001000u, 30000));
  TEST_ASSERT_TRUE(sent.overdue(0x00008000u, 30000));
}

static void giving_back_to_a_full_queue_drops_the_oldest_like_the_queue_itself() {
  Ring<int, 3> kept;
  Sent sent;
  sent.add(1, 0, 1);
  sent.add(2, 0, 2);
  kept.push(3);
  kept.push(4);
  sent.giveBack(kept);  // room for one more: 2 goes in, the oldest (1) is dropped and counted
  TEST_ASSERT_EQUAL(3, kept.size());
  TEST_ASSERT_EQUAL(1, kept.dropped());
  TEST_ASSERT_EQUAL(2, kept.front());
  kept.pop();
  TEST_ASSERT_EQUAL(3, kept.front());
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(confirmed_readings_leave_and_the_rest_go_back_first_in_order);
  RUN_TEST(a_late_or_unknown_confirmation_changes_nothing_else);
  RUN_TEST(full_means_send_nothing_more);
  RUN_TEST(overdue_only_when_the_oldest_waits_too_long);
  RUN_TEST(overdue_survives_the_millis_wrap);
  RUN_TEST(giving_back_to_a_full_queue_drops_the_oldest_like_the_queue_itself);
  return UNITY_END();
}
