// 弾: Rigidbody の velocity で上へ飛ぶ（プレハブで決めてある）。敵に当たったら両方消える
#include "engine.h"

class Bullet : public Behaviour {
 public:
  void update() override {
    if (transform().position.y < -20) destroy(&game_object());  // 画面の外に出たら消す
  }

  void on_trigger(GameObject* other) override {
    if (other->tag != "Enemy") return;
    destroy(other);
    destroy(&game_object());
    Audio::play(Sound::Hit);
    if (GameObject* o = find("Ship"))
      if (Ship* ship = o->get_component<Ship>()) ship->add_score(100);
  }
};
REGISTER_SCRIPT(Bullet);
