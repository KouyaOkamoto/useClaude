// プレイヤー: ←→（A・D・ゲームパッド）で左右に動く。ボールに当たると HP が減る。一時停止中とゲームオーバーのあとは動かない
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 260;

  void start() override { game = Game::get(); }

  void update() override {
    if (!game || game->paused() || game->over()) return;
    Vector3& p = transform().position;
    p.x = std::clamp(p.x + Input::horizontal() * speed * Time::delta_time(), 22.0f, Screen::WIDTH - 22.0f);
  }

  void on_trigger(GameObject* other) override {
    if (other->tag != "Ball" || !game || game->over()) return;
    destroy(other);
    game->damage();
  }

 private:
  Game* game = nullptr;
};
REGISTER_SCRIPT(Player, speed);
