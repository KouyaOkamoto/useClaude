// 動く足場: 最初の位置を中心に、左右に行ったり来たりする
#include "engine.h"

class MovingPlatform : public Behaviour {
 public:
  float distance = 48;  // 動くはば（片側）
  float speed = 1.5f;   // 速さ

  void start() override { origin = transform().position; }

  void update() override {
    float x = std::sin(Time::elapsed() * speed) * distance;
    transform().position = origin + Vector2{x, 0};
  }

 private:
  Vector2 origin;
};
REGISTER_SCRIPT(MovingPlatform, distance, speed);
