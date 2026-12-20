// 低重力ゾーン（Trigger）: プレイヤーが入ったらシーンの重力の倍率（Physics::set_gravity_scale）を下げ、出たら（on_trigger_exit）もどす
#include "engine.h"

class GravityZone : public Behaviour {
 public:
  float scale = 0.35f;

  void on_trigger(GameObject* other) override {
    if (other->has_tag("Player")) Physics::set_gravity_scale(scale);
  }

  void on_trigger_exit(GameObject* other) override {
    if (other->has_tag("Player")) Physics::set_gravity_scale(1);
  }
};
REGISTER_SCRIPT(GravityZone, scale);
