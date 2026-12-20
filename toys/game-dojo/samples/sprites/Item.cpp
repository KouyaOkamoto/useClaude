// アイテム: kind が 0 ならリンゴ（10 点）、1 なら星（50 点）。
// Hero.cpp がこのクラスを使うので、Project の Scripts では Hero より先に置く
// 絵は 1 枚の items.png に並べてあって、Sprite の region（画像の中の使う範囲）で 1 つを切り出す
#include <cmath>

#include "engine.h"

class Item : public Behaviour {
 public:
  int kind = 0;

  int points() const { return kind == 1 ? 50 : 10; }

  void start() override {
    if (Sprite* sprite = get_component<Sprite>()) sprite->region = Rect{kind * 16.0f, 0, 16, 16};  // kind を変えるだけで絵も変わる
    base_y = transform().position.y;
  }

  void update() override {
    // ふわふわ上下に動かす（位置によって少しずらす）
    Vector3 p = transform().position;
    transform().position = Vector2{p.x, base_y + std::sin(Time::elapsed() * 4 + p.x * 0.05f) * 3};
  }

 private:
  float base_y = 0;
};
REGISTER_SCRIPT(Item, kind);
