// 敵を出す係（形のないオブジェクトに付ける）。だんだん間かくを短くする
#include "engine.h"

class EnemySpawner : public Behaviour {
 public:
  float interval = 0.9f;  // 敵を出す間かく（秒）

  void update() override {
    GameObject* ship = find("Ship");
    if (!ship || !ship->active) return;  // ゲームオーバーなら出さない

    timer -= Time::delta_time();
    if (timer > 0) return;
    timer = interval;
    interval = std::max(0.35f, interval * 0.97f);

    GameObject* enemy = instantiate("Enemy", Vector2{Rand::range(40, Screen::WIDTH - 40), -20});
    enemy->get_component<Rigidbody>()->velocity = Vector2{0, Rand::range(70, 150)};
  }

 private:
  float timer = 1;
};
REGISTER_SCRIPT(EnemySpawner, interval);
