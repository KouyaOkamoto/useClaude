// プレイヤー: ←→ で移動、スペースでジャンプ。
// シーンには置いていない。Game Mode の「プレイヤー」に選んであるので、PlayerStart の所に自動で出る
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 170;
  float jump = 520;

  void update() override {
    auto* rb = get_component<Rigidbody>();
    rb->velocity.x = Input::horizontal() * speed;
    if ((Input::get_key_down(Key::Space) || Input::get_key_down(Key::PadA)) && rb->grounded()) {
      rb->velocity.y = -jump;
      Audio::play(Sound::Jump);
    }
  }
};
REGISTER_SCRIPT(Player, speed, jump);
