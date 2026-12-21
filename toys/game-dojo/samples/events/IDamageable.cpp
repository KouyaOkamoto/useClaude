// ダメージを受けられるもの（インターフェース）。Player・Enemy・Crate がこれを実装する。
// 種類が違っても get_component<IDamageable>() や find_all_of_type<IDamageable>() で探して、同じ take_damage で呼べる
// C++ では「純粋仮想関数（= 0）だけのクラス」をインターフェースとして使う。ほかのファイルからは #include "IDamageable.cpp" で読む
#pragma once
#include "engine.h"

class IDamageable {
 public:
  virtual ~IDamageable() = default;
  virtual void take_damage(int amount) = 0;
};
