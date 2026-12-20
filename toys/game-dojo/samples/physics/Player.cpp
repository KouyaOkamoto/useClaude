// プレイヤー: ←→ で加速する（手を離すと床の friction で止まる。氷の上はすべる）。Space でジャンプ。
// いま触れている床を on_collision / on_collision_exit で覚えて、どこにいるかを Game に知らせる（タグ "Ground" と "Ground.Ice"）
#include "engine.h"

class Player : public Behaviour {
 public:
  float accel = 1600;
  float max_speed = 240;
  float jump = 460;

  void start() override { rb_ = get_component<Rigidbody>(); }

  void update() override {
    if (!rb_) return;
    rb_->velocity.x = std::clamp(rb_->velocity.x + Input::horizontal() * accel * Time::delta_time(), -max_speed, max_speed);
    bool jump_key = Input::get_key_down(Key::Space) || Input::get_key_down(Key::Up) || Input::get_key_down(Key::W) || Input::get_key_down(Key::PadA);
    if (jump_key && rb_->grounded()) {
      rb_->velocity.y = -jump;
      Audio::play(Sound::Jump);
    }
    // has_tag("Ground") は "Ground.Ice" にも当たる（階層タグ）
    bool ice = std::any_of(grounds_.begin(), grounds_.end(), [](GameObject* g) { return g->has_tag("Ground.Ice"); });
    Game::state = ice ? "氷の上（すべる）" : !grounds_.empty() ? "ふつうの床" : "空中";

    if (Game::show_debug) {
      // デバッグ表示: 当たり判定の箱・速さの向き（赤い線）・横の速さの数。
      // update は物理（動かす）の前なので、動いているあいだは 1 フレームぶん後ろにかかる
      Vector3 p = transform().position;
      Debug::draw_box(p, Vector2(24, 24), YELLOW);
      Debug::draw_line(p, p + rb_->velocity * 0.2f, RED);
      Debug::draw_text(p + Vector3(0, -34), "vx " + std::to_string(int(rb_->velocity.x)), WHITE);
    }
  }

  void on_collision(const Collision& c) override {
    if (c.other->has_tag("Ground") && std::find(grounds_.begin(), grounds_.end(), c.other) == grounds_.end()) grounds_.push_back(c.other);
  }

  void on_collision_exit(GameObject* other) override {
    grounds_.erase(std::remove(grounds_.begin(), grounds_.end(), other), grounds_.end());
  }

  void on_trigger(GameObject* other) override {
    if (!other->has_tag("Item")) return;  // 葉っぱのタグは "Item.Leaf"
    destroy(other);
    Game::score++;
    Audio::play(Sound::Coin);
  }

 private:
  Rigidbody* rb_ = nullptr;
  std::vector<GameObject*> grounds_;
};
REGISTER_SCRIPT(Player, accel, max_speed, jump);
