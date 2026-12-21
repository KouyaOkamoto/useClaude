// 噴水: ゆらゆら大きさを変えるだけ。音は AudioSource（Loop・再生時に鳴らす・Spatial）が鳴らしている
#include "engine.h"

class Fountain : public Behaviour {
 public:
  void update() override {
    float k = 1 + 0.06f * std::sin(Time::elapsed() * 5);
    transform().scale = Vector3{k, k, 1};
  }
};
REGISTER_SCRIPT(Fountain);
