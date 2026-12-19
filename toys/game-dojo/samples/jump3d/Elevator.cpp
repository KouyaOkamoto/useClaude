// エレベーター: low と high の高さを行ったり来たりする。Rigidbody はないが、上に乗ったものは押し上げられる
#include "engine.h"

class Elevator : public Behaviour {
 public:
  float low = 1;
  float high = 4;
  float speed = 1;  // 大きいほど速く往復する

  void update() override {
    float t = 0.5f - 0.5f * std::cos(Time::elapsed() * speed);  // 0 → 1 → 0 となめらかに
    transform().position.y = low + (high - low) * t;
  }
};
REGISTER_SCRIPT(Elevator, low, high, speed);
