// コイン: くるくる回って、プレイヤーが近づいたら拾われる
// （ScoreBoard を使うので、Project の Scripts で ScoreBoard.cpp より下に置く）
#include "engine.h"

class Coin : public Behaviour {
 public:
  float spin = 180;  // 1 秒に回る角度（度）

  void start() override { player = find_with_tag("Player"); }

  void update() override {
    transform().rotate(0, spin * Time::delta_time(), 0);
    // 3D の当たり判定はまだエンジンにないので、プレイヤーとの距離で調べる
    if (player && Vector3::distance(transform().position, player->transform().position) < 1) {
      if (auto* score = find("Score"))
        if (auto* board = score->get_component<ScoreBoard>()) board->add(1);
      Audio::play(Sound::Coin);
      destroy(&game_object());
    }
  }

 private:
  GameObject* player = nullptr;
};
REGISTER_SCRIPT(Coin, spin);
