// チェックポイントの旗: 触れると、次のやりなおし（GameMode::respawn）がここからになる。旗には PlayerStart も付けてある
#include "engine.h"

class Checkpoint : public Behaviour {
 public:
  void on_trigger(GameObject* other) override {
    if (other != GameMode::player() || GameMode::start_name() == game_object().name) return;
    GameMode::set_start_name(game_object().name);
    Audio::play(Sound::Coin);
  }

  void update() override {
    get_component<Shape>()->color = GameMode::start_name() == game_object().name ? Color(0x22c55e) : Color(0x9ca3af);
  }
};
REGISTER_SCRIPT(Checkpoint);
