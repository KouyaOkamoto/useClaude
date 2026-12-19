// ゴールの旗: プレイヤーが（Trigger の）当たり判定に入ったらゴール
#include "engine.h"

class Goal : public Behaviour {
 public:
  void on_trigger(GameObject* other) override {
    if (done || other->tag != "Player") return;
    done = true;
    if (auto* score = find("Score")) score->get_component<ScoreBoard>()->finish();
    Audio::play(Sound::Select);
  }

 private:
  bool done = false;
};
REGISTER_SCRIPT(Goal);
