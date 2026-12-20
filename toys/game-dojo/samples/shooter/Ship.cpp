// 自機: 矢印キーで動いて、スペース（Z）で弾を撃つ。敵に当たったらゲームオーバー
// Bullet.cpp がこのクラスを使うので、Project の Scripts ではこのファイルを先に置く
#include "engine.h"

class Ship : public Behaviour {
 public:
  float speed = 240;
  float fireInterval = 0.18f;  // 弾を撃つ間かく（秒）

  void start() override {
    if (GameObject* o = find("Score")) score_label = o->get_component<Label>();
  }

  void update() override {
    Vector2 p = transform().position + Vector2{Input::get_axis("Horizontal"), Input::get_axis("Vertical")} * speed * Time::delta_time();
    p.x = std::clamp(p.x, 16.0f, Screen::WIDTH - 16.0f);
    p.y = std::clamp(p.y, 140.0f, Screen::HEIGHT - 14.0f);
    transform().position = p;

    cooldown -= Time::delta_time();
    // Fire は入力アクション（Space・Z・パッドの A と R）。押している間、fireInterval ごとに撃つ
    if (Input::get_action("Fire") && cooldown <= 0) {
      instantiate("Bullet", transform().position + Vector2{0, -20});  // プレハブから弾を作る
      Audio::play(Sound::Shoot);
      cooldown = fireInterval;
    }
  }

  void on_trigger(GameObject* other) override {
    if (other->tag != "Enemy") return;
    destroy(other);
    Audio::play(Sound::Explode);
    game_object().set_active(false);  // 自機を止めて隠す
    if (GameObject* o = find("Message"))
      if (Label* m = o->get_component<Label>()) m->text = "GAME OVER\nスコア " + std::to_string(score);
    Debug::log("ゲームオーバー（スコア " + std::to_string(score) + "）");
  }

  // Bullet から呼ばれる
  void add_score(int points) {
    score += points;
    if (score_label) score_label->text = "スコア " + std::to_string(score);
  }

 private:
  float cooldown = 0;
  int score = 0;
  Label* score_label = nullptr;
};
REGISTER_SCRIPT(Ship, speed, fireInterval);
