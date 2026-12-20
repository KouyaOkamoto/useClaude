// 降ってくるボール（プレハブ）。画面の下に出たら消える
#include "engine.h"

class Ball : public Behaviour {
 public:
  void update() override {
    if (transform().position.y > Screen::HEIGHT + 20) destroy(&game_object());
  }
};
REGISTER_SCRIPT(Ball);
