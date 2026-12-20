// 戦車: 矢印キー（WASD）で走る・Z / X で砲台を回す・Space で撃つ
// 荷物（Box）に触れると set_parent で自分の子にして頭の上に乗せて運ぶ。C で下ろす。GOAL に運ぶと届けたことになる
#include "engine.h"

class Tank : public Behaviour {
 public:
  float speed = 120;
  float turn = 150;  // 砲台が回る速さ（度 / 秒）
  float bullet = 320;  // 弾の速さ

  void start() override {
    rb = get_component<Rigidbody>();
    turret = transform().find("Turret");                // 子は transform().find で名前から探す
    muzzle = transform().find("Turret/Barrel/Muzzle");  // 孫やその先は「/」でつなぐ
    if (GameObject* o = find("Info")) info = o->get_component<Label>();
    total = int(find_all_with_tag("Box").size());
    show();
  }

  void update() override {
    rb->velocity = Vector2{Input::horizontal(), Input::vertical()}.normalized() * speed;
    // 砲台は戦車の子なので、戦車が走るといっしょに動く。rotation は戦車から見た角度
    if (Input::get_key(Key::Z)) turret->rotation -= turn * Time::delta_time();
    if (Input::get_key(Key::X)) turret->rotation += turn * Time::delta_time();
    if (Input::get_key_down(Key::Space)) fire();
    if (Input::get_key_down(Key::C)) drop();
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Box" && !carrying) {
      carrying = other;
      // false: 見た目の位置を保たずに、親（戦車）から見た値をそのまま使う → すぐ下で頭の上に置く
      other->transform().set_parent(&transform(), false);
      other->transform().position = Vector2{0, -34};
      Audio::play(Sound::Coin);
    } else if (other->tag == "Goal" && carrying) {
      destroy(carrying);  // 子を destroy しても、親（戦車）はそのまま
      carrying = nullptr;
      delivered++;
      Audio::play(Sound::Select);
      show();
    }
  }

 private:
  Rigidbody* rb = nullptr;
  Transform* turret = nullptr;
  Transform* muzzle = nullptr;
  GameObject* carrying = nullptr;  // 頭の上に乗せている荷物
  Label* info = nullptr;
  int delivered = 0;
  int total = 0;

  void fire() {
    // 砲口（muzzle）のワールドの位置から、砲台の中心 → 砲口の向きに撃つ
    Vector2 from = muzzle->world_position();
    Vector2 dir = (from - Vector2(turret->world_position())).normalized();
    GameObject* shot = instantiate("Bullet", from);
    shot->get_component<Rigidbody>()->velocity = dir * bullet;
    Audio::play(Sound::Shoot);
  }

  void drop() {
    if (!carrying) return;
    // 親を外す。2 つめを省くと（true）見た目の位置はそのまま。いまの頭の上に置いていく
    carrying->transform().set_parent(nullptr);
    carrying = nullptr;
  }

  void show() {
    if (!info) return;
    if (delivered == total) info->text = "ぜんぶ届けた！";
    else info->text = "荷物 " + std::to_string(delivered) + " / " + std::to_string(total) + "   矢印: 走る  Z X: 砲台  Space: 撃つ  C: 下ろす";
  }
};
REGISTER_SCRIPT(Tank, speed, turn, bullet);
