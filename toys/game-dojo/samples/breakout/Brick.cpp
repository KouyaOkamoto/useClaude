// ブロック: ボールが当たったら消えて、点が入る
#include "engine.h"

class Brick : public Behaviour {
 public:
  int points = 10;

  void on_collision(const Collision& collision) override {
    if (collision.other->tag != "Ball") return;
    destroy(&game_object());
    Audio::play(Sound::Hit);
    if (GameObject* o = find("GameManager"))
      if (auto* gm = o->get_component<GameManager>()) gm->add_score(points);
  }
};
REGISTER_SCRIPT(Brick, points);
