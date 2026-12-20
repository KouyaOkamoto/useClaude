// プレイヤー: ←→ で移動、スペース（↑・Z）でジャンプ。落ちたら最初の場所に戻る
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 180;
  float jump = 520;

  void start() override {
    rb = get_component<Rigidbody>();
    if (GameObject* o = find("Info")) info = o->get_component<Label>();
    start_pos = transform().position;
  }

  void update() override {
    // 入力アクション（何も選んでいないときのインスペクター →「入力」）。キーボードでもゲームパッドでも同じ書き方
    rb->velocity.x = Input::get_axis("Move") * speed;

    // 地面や足場の上に乗っているときだけジャンプできる（grounded）
    bool jump_key = Input::get_action_down("Jump");  // Space・↑・Z・パッドの A（どれに割り当てるかはプロジェクトの設定で変えられる）
    if (jump_key && rb->grounded()) {
      rb->velocity.y = -jump;  // 上は y がマイナス
      Audio::play(Sound::Jump);
    }

    if (transform().position.y > Screen::HEIGHT + 60) {
      transform().position = start_pos;
      rb->velocity = Vector2::zero();
      Audio::play(Sound::Hit);
      show("落ちた！ もう一度");
    }
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Coin") {
      destroy(other);
      coins++;
      Audio::play(Sound::Coin);
      show("コイン " + std::to_string(coins) + " 枚");
    } else if (other->tag == "Goal") {
      Audio::play(Sound::Select);
      show("ゴール！ コイン " + std::to_string(coins) + " 枚");
    }
  }

 private:
  Rigidbody* rb = nullptr;
  Label* info = nullptr;
  Vector2 start_pos;
  int coins = 0;

  void show(const std::string& text) {
    if (info) info->text = text;
  }
};
REGISTER_SCRIPT(Player, speed, jump);
