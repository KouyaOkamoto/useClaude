// トゲ: 触れたものが IDamageable なら（プレイヤーでも敵でも）ダメージ。相手のクラスを知らなくてよい
#include "IDamageable.cpp"

class Spikes : public Behaviour {
 public:
  int damage = 1;

  void on_trigger(GameObject* other) override {
    if (auto* d = other->get_component<IDamageable>()) d->take_damage(damage);
  }
};
REGISTER_SCRIPT(Spikes, damage);
