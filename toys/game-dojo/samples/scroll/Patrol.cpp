// 敵: 左右に歩いて、前に地面がない・壁があるときは向きを変える（Physics::raycast で調べる）
#include "engine.h"

class Patrol : public Behaviour {
 public:
  float speed = 60;

  void start() override {
    rb = get_component<Rigidbody>();
    col = get_component<Collider>();
  }

  void update() override {
    Vector3 p = transform().position;
    float half = col->size.x * transform().scale.x / 2;
    RaycastHit hit;
    // 1 歩先の足もとから下に線を飛ばす（Ground レイヤーだけに当てる）
    Vector2 foot{p.x + dir * (half + 2), p.y};
    bool ground = Physics::raycast(foot, Vector2::down(), 40, hit, {"Ground"});
    // 前に壁があるか（自分の中から飛ばしても、自分には当たらない）
    bool wall = Physics::raycast(p, Vector2{dir, 0}, half + 4, hit, {"Ground"});
    if (rb->grounded() && (!ground || wall)) dir = -dir;
    rb->velocity.x = dir * speed;
  }

 private:
  float dir = -1;
  Rigidbody* rb = nullptr;
  Collider* col = nullptr;
};
REGISTER_SCRIPT(Patrol, speed);
