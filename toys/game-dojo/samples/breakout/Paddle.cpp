// パドル: ←→ で動く。マウス・タッチで押している間は、その位置についていく
#include "engine.h"

class Paddle : public Behaviour {
 public:
  float speed = 360;

  void update() override {
    Vector2 p = transform().position;
    if (Input::get_mouse_button()) p.x = Input::mouse_position().x;
    p.x += Input::horizontal() * speed * Time::delta_time();

    float half = get_component<Shape>()->size.x * transform().scale.x / 2;
    p.x = std::clamp(p.x, 8 + half, Screen::WIDTH - 8 - half);  // 壁の内側だけ
    transform().position = p;
  }
};
REGISTER_SCRIPT(Paddle, speed);
