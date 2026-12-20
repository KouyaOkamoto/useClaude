// キラッ: くり返さないアニメ（kira）を 1 回再生して、終わったら（is_playing() が false になったら）消える
#include "engine.h"

class Sparkle : public Behaviour {
 public:
  void start() override { anim = get_component<Flipbook>(); }

  void update() override {
    if (anim && !anim->is_playing()) destroy(&game_object());
  }

 private:
  Flipbook* anim = nullptr;
};
REGISTER_SCRIPT(Sparkle);
