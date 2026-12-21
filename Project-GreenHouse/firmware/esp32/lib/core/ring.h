// Fixed-size FIFO that drops its oldest entry when full and counts the drops.
// Used for Readings kept during an outage (120) and events kept during an outage (20), CONTRACT §2.2/§2.5.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace gh {

template <typename T, size_t N>
class Ring {
 public:
  void push(const T& item) {
    if (count_ == N) {
      head_ = (head_ + 1) % N;
      count_--;
      dropped_++;
    }
    items_[(head_ + count_) % N] = item;
    count_++;
  }
  // Puts back an entry older than everything queued. When full, that entry is the one dropped (counted).
  void pushFront(const T& item) {
    if (count_ == N) {
      dropped_++;
      return;
    }
    head_ = (head_ + N - 1) % N;
    items_[head_] = item;
    count_++;
  }
  const T& front() const { return items_[head_]; }
  void pop() {
    if (count_ == 0) return;
    head_ = (head_ + 1) % N;
    count_--;
  }
  size_t size() const { return count_; }
  bool empty() const { return count_ == 0; }
  uint32_t dropped() const { return dropped_; }
  static constexpr size_t capacity() { return N; }

 private:
  T items_[N] = {};
  size_t head_ = 0, count_ = 0;
  uint32_t dropped_ = 0;
};

}  // namespace gh
