// プレイヤー: 矢印キー（WASD）で動いて、コインに触れたら集める
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 160;  // REGISTER_SCRIPT に書いたのでインスペクターで変えられる（再生中でも）

  void start() override {
    rb = get_component<Rigidbody>();
    if (GameObject* s = find("Score")) score = s->get_component<Label>();
    total = int(find_all_with_tag("Coin").size());
    show_score();
  }

  void update() override {
    // 斜めでも同じ速さになるように、長さ 1 にしてから speed をかける
    Vector2 dir = Vector2{Input::horizontal(), Input::vertical()}.normalized();
    rb->velocity = dir * speed;
  }

  // is_trigger の Collider（コイン）に触れた瞬間に呼ばれる
  void on_trigger(GameObject* other) override {
    if (other->tag != "Coin") return;
    destroy(other);
    coins++;
    Audio::play(Sound::Coin);
    show_score();
    if (coins == total) Debug::log("ぜんぶ集めた！");
  }

 private:
  Rigidbody* rb = nullptr;
  Label* score = nullptr;
  int coins = 0;
  int total = 0;

  void show_score() {
    if (!score) return;
    if (coins == total) score->text = "クリア！";
    else score->text = "コイン " + std::to_string(coins) + " / " + std::to_string(total);
  }
};
REGISTER_SCRIPT(Player, speed);
