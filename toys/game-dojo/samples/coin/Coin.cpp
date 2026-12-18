// コイン: 横の大きさを変えて、くるくる回っているように見せる
#include "engine.h"

class Coin : public Behaviour {
 public:
  float spin = 3;  // 回る速さ

  void start() override {
    phase = transform().position.x * 0.05f;  // コインごとに少しずらす
  }

  void update() override {
    float w = std::fabs(std::cos(Time::elapsed() * spin + phase));
    transform().scale = Vector2{0.15f + w * 0.85f, 1};
  }

 private:
  float phase = 0;
};
REGISTER_SCRIPT(Coin, spin);
