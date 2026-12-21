// Readings handed to the MQTT client but not yet confirmed by the broker (QoS 1 PUBACK), oldest first.
// The MQTT client counts a message as sent once it is queued, so a link that dies before the Node
// notices would lose it; this keeps each one until its PUBACK and gives the rest back to the replay
// queue, ahead of anything newer, when the link is lost or a confirmation is overdue (CONTRACT §2.2).
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace gh {

template <typename T, size_t N>
class Inflight {
 public:
  bool full() const { return count_ == N; }
  size_t size() const { return count_; }

  // Call only when !full().
  void add(int msgId, uint32_t sentMs, const T& item) {
    if (full()) return;
    slots_[count_++] = Slot{msgId, sentMs, item};
  }

  void confirm(int msgId) {
    for (size_t i = 0; i < count_; i++) {
      if (slots_[i].msgId != msgId) continue;
      for (size_t j = i + 1; j < count_; j++) slots_[j - 1] = slots_[j];
      count_--;
      return;
    }
  }

  // The oldest has waited longer than afterMs for its confirmation.
  bool overdue(uint32_t nowMs, uint32_t afterMs) const { return count_ > 0 && nowMs - slots_[0].sentMs > afterMs; }

  // Everything unconfirmed goes to the front of `kept`, oldest first. The broker may still have some of
  // them; the server drops the copies by (bootId, seq).
  template <typename Q>
  void giveBack(Q& kept) {
    while (count_ > 0) kept.pushFront(slots_[--count_].item);
  }

 private:
  struct Slot {
    int msgId;
    uint32_t sentMs;
    T item;
  };
  Slot slots_[N] = {};
  size_t count_ = 0;
};

}  // namespace gh
