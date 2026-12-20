// 弾: 戦車が velocity を決めて飛ばす。的に当たったら両方消える。壁に当たるか、life 秒たったら消える
// （プレハブの子の Glow も、instantiate でいっしょに作られて、destroy でいっしょに消える）
#include "engine.h"

class Bullet : public Behaviour {
 public:
  float life = 1.5f;

  void update() override {
    life -= Time::delta_time();
    if (life <= 0) destroy(&game_object());
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Target") {
      destroy(other);
      destroy(&game_object());
      Audio::play(Sound::Hit);
    } else if (other->tag == "Wall") {
      destroy(&game_object());
    }
  }
};
REGISTER_SCRIPT(Bullet, life);
