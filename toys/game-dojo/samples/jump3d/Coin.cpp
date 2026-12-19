// コイン: くるくる回る。Is Trigger の Collider なので、プレイヤーが重なると on_trigger が呼ばれる
#include "engine.h"

class Coin : public Behaviour {
 public:
  float spin = 180;  // 1 秒に回る角度（度）

  void update() override { transform().rotate(0, spin * Time::delta_time(), 0); }

  void on_trigger(GameObject* other) override {
    if (other->tag != "Player") return;
    if (auto* score = find("Score")) score->get_component<ScoreBoard>()->add(1);
    Audio::play(Sound::Coin);
    destroy(&game_object());
  }
};
REGISTER_SCRIPT(Coin, spin);
