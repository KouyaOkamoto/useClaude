// 敵（カブトムシ）: minX から maxX の間を行ったり来たりする。絵は右向きなので、左に進むときは flip_x で反転する
#include "engine.h"

class Patrol : public Behaviour {
 public:
  float speed = 50;
  float minX = 0;  // 名前は C# 版とそろえてある
  float maxX = 480;

  void start() override {
    rb = get_component<Rigidbody>();
    sprite = get_component<Sprite>();
  }

  void update() override {
    float x = transform().position.x;
    if (x < minX) dir = 1;
    else if (x > maxX) dir = -1;
    rb->velocity.x = dir * speed;
    sprite->flip_x = dir < 0;
  }

 private:
  float dir = 1;
  Rigidbody* rb = nullptr;
  Sprite* sprite = nullptr;
};
REGISTER_SCRIPT(Patrol, speed, minX, maxX);
