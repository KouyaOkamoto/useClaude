// 箱: ボムを当てると壊れる。Enemy とは別のクラスでも、IDamageable を実装しているので同じように探して呼べる
// ほかのスクリプト（Hud など）からも #include するので、#pragma once で 1 回だけ読まれるようにする
#pragma once
#include "IDamageable.cpp"

class Crate : public Behaviour, public IDamageable {
 public:
  int points = 10;

  Event<int> broken;  // 壊れたとき（もらえる点）

  void take_damage(int amount) override {
    if (game_object().is_destroyed()) return;
    broken.invoke(points);
    destroy(&game_object());
  }
};
REGISTER_SCRIPT(Crate, points);
