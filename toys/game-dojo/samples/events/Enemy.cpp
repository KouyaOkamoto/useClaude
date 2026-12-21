// 敵: 左右に行ったり来たり。プレイヤーにぶつかるとダメージ。IDamageable なので、ボムやトゲで HP が減る
// ほかのスクリプト（Hud など）からも #include するので、#pragma once で 1 回だけ読まれるようにする
#pragma once
#include "IDamageable.cpp"
#include "Player.cpp"

class Enemy : public Behaviour, public IDamageable {
 public:
  float speed = 70;
  int hp = 2;
  int points = 100;

  Event<int> defeated;  // 倒されたとき（もらえる点を渡す）。Hud が登録する

  void start() override {
    rb = get_component<Rigidbody>();
    // プレイヤーがやられたら知らせてもらう。この敵が destroy されたら、自動で外れる（もう呼ばれない）
    if (GameObject* p = find("Player"))
      if (Player* player = p->get_component<Player>()) player->died.add(this, &Enemy::cheer);
  }

  void update() override {
    rb->velocity = cheering ? Vector2{0, 0} : Vector2{dir * speed, 0};
    if (cheering) transform().rotation += 360 * Time::delta_time();  // よろこんで回る
  }

  void on_collision(const Collision& c) override {
    // 横からぶつかったら向きを変える（normal は相手から自分への向き）
    if (c.normal.x > 0.5f) dir = 1;
    else if (c.normal.x < -0.5f) dir = -1;
    if (c.other->has_tag("Player"))
      if (auto* d = c.other->get_component<IDamageable>()) d->take_damage(1);
  }

  void take_damage(int amount) override {
    if (hp <= 0) return;
    hp -= amount;
    get_component<Shape>()->color = WHITE;
    Tween::color(&game_object(), Color(239, 68, 68), 0.3f);
    if (hp <= 0) {
      defeated.invoke(points);  // 登録した全員（Hud）に知らせてから消える
      destroy(&game_object());
    }
  }

 private:
  float dir = 1;
  bool cheering = false;
  Rigidbody* rb = nullptr;

  void cheer() { cheering = true; }
};
REGISTER_SCRIPT(Enemy, speed, hp, points);
