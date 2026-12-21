// プレイヤー: 矢印キーで動く。スペースでジャンプの音（毎回少し高さを変える）、コインとベルに触れると音が鳴る
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 170;

  void start() override { rb = get_component<Rigidbody>(); }

  void update() override {
    Vector2 dir = Vector2{Input::horizontal(), Input::vertical()}.normalized();
    rb->velocity = dir * speed;
    if (Input::get_key_down(Key::Space)) {
      // Audio::play("名前", 音量, ピッチ)。ピッチを少しずつ変えると、同じ音でも聞き飽きにくい
      Audio::play("jump", 0.8f, Rand::range(0.9f, 1.25f));
      transform().scale = Vector3{1.3f, 0.7f, 1};
      Tween::scale(&game_object(), Vector3{1, 1, 1}, 0.25f, Ease::OutBack);
    }
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Coin") {
      // コインのあった場所で鳴らす。画面の右のほうなら右から聞こえる
      Audio::play_at("coin", other->transform().position);
      destroy(other);
    } else if (other->tag == "Bell") {
      // ベルにつけた AudioSource を鳴らす（Spatial なので、離れるほど小さい）
      other->get_component<AudioSource>()->play();
      other->transform().rotation = 25;
      Tween::rotate(other, 0, 0.6f, Ease::OutElastic);
    }
  }

 private:
  Rigidbody* rb = nullptr;
};
REGISTER_SCRIPT(Player, speed);
