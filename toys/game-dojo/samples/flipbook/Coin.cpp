// コイン: 回るアニメ（coin）はシーンの Flipbook で再生している。全部が同じに回らないように、
// はじめのコマ（frame）を位置でずらす
#include "engine.h"

class Coin : public Behaviour {
 public:
  void start() override {
    Flipbook* anim = get_component<Flipbook>();
    if (anim && anim->frame_count() > 0) anim->set_frame(int(transform().position.x / 50) % anim->frame_count());
  }
};
REGISTER_SCRIPT(Coin);
