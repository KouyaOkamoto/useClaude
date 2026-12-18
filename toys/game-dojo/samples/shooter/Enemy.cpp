// 敵: 下へ進みながら（Rigidbody）、左右にゆれる
#include "engine.h"

class Enemy : public Behaviour {
 public:
  float wobble = 40;  // ゆれるはば

  void start() override {
    x0 = transform().position.x;
    t = Rand::range(0, 6.28f);
  }

  void update() override {
    t += Time::delta_time() * 2;
    transform().position = Vector2{x0 + std::sin(t) * wobble, transform().position.y};
    if (transform().position.y > Screen::HEIGHT + 30) destroy(&game_object());
  }

 private:
  float x0 = 0;
  float t = 0;
};
REGISTER_SCRIPT(Enemy, wobble);
