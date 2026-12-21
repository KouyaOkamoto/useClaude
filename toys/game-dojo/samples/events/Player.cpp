// プレイヤー: 矢印キーで動いて、スペースでまわりにボム。HP が変わった・やられたことをイベントで知らせる
// ほかのスクリプト（Hud など）からも #include するので、#pragma once で 1 回だけ読まれるようにする
#pragma once
#include "IDamageable.cpp"

class Player : public Behaviour, public IDamageable {
 public:
  float speed = 160;
  int max_hp = 5;
  float bomb_range = 70;

  // ほかのスクリプトに知らせるイベント（Hud・Enemy が add で登録する）
  Event<int, int> health_changed;  // いまの HP と最大の HP
  Event<> died;

  void start() override {
    hp = max_hp;
    rb = get_component<Rigidbody>();
    shape = get_component<Shape>();
  }

  void update() override {
    if (dead) {
      rb->velocity = Vector2{0, 0};
      return;
    }
    rb->velocity = Vector2{Input::horizontal(), Input::vertical()}.normalized() * speed;
    // ダメージを受けたあとの無敵の間は点滅
    bool blink = Time::elapsed() < safe_until && int(Time::elapsed() * 10) % 2 == 0;
    shape->color = blink ? WHITE : Color(79, 195, 247);
    if (Input::get_key_down(Key::Space)) bomb();
  }

  void take_damage(int amount) override {
    if (dead || Time::elapsed() < safe_until) return;
    hp = std::max(0, hp - amount);
    safe_until = Time::elapsed() + 1;
    Audio::play(Sound::Hit);
    health_changed.invoke(hp, max_hp);  // 登録した全員に知らせる
    if (hp == 0) {
      dead = true;
      shape->color = GRAY;
      died.invoke();
    }
  }

 private:
  int hp = 0;
  float safe_until = 0;  // この時間（Time::elapsed()）まではダメージを受けない
  bool dead = false;
  Rigidbody* rb = nullptr;
  Shape* shape = nullptr;

  void bomb() {
    Debug::draw_box(transform().position, Vector2{bomb_range * 2, bomb_range * 2}, ORANGE, 0.15f);
    Audio::play(Sound::Explode);
    // IDamageable を実装したものを全部探す（敵でも箱でも同じ呼び方でダメージを与えられる）
    for (IDamageable* d : find_all_of_type<IDamageable>()) {
      if (d == this) continue;
      // IDamageable はスクリプト（Component）が実装しているので、dynamic_cast で位置が取れる
      auto* c = dynamic_cast<Component*>(d);
      if (c && (c->transform().position - transform().position).length() <= bomb_range) d->take_damage(1);
    }
  }
};
REGISTER_SCRIPT(Player, speed, max_hp, bomb_range);
