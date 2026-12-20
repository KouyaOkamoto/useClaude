// プレイヤー: ←→ で移動、スペース（↑・Z）でジャンプ。敵は上から踏むと倒せる。
// コインは Item レイヤー（Player と「重なるだけ」の組）なので、is_trigger にしなくても on_trigger が呼ばれる
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 200;
  float jump = 560;

  void start() override {
    rb = get_component<Rigidbody>();
    if (GameObject* o = find("GameManager")) gm = o->get_component<GameManager>();
    start_pos = transform().position;
  }

  void update() override {
    if (gm && gm->is_over()) {
      rb->velocity.x = 0;
      return;
    }
    rb->velocity.x = Input::horizontal() * speed;
    bool jump_key = Input::get_key_down(Key::Space) || Input::get_key_down(Key::Up) || Input::get_key_down(Key::Z);
    if (jump_key && rb->grounded()) {
      rb->velocity.y = -jump;
      Audio::play(Sound::Jump);
    }
    if (transform().position.y > Screen::HEIGHT + 80) respawn();  // 穴に落ちた
  }

  void on_collision(const Collision& c) override {
    if (c.other->tag != "Enemy") return;
    if (c.normal.y < -0.5f) {  // 相手から自分への向きが上（2D は上が -y）= 上から踏んだ
      destroy(c.other);
      rb->velocity.y = -jump * 0.6f;
      Audio::play(Sound::Hit);
      if (gm) gm->add_score(100);
    } else {
      respawn();
    }
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Coin") {
      destroy(other);
      Audio::play(Sound::Coin);
      if (gm) gm->add_score(10);
    } else if (other->tag == "Goal") {
      Audio::play(Sound::Select);
      if (gm) gm->goal();
    }
  }

 private:
  Rigidbody* rb = nullptr;
  GameManager* gm = nullptr;
  Vector2 start_pos;

  void respawn() {
    transform().position = start_pos;
    rb->velocity = Vector2::zero();
    Audio::play(Sound::Explode);
  }
};
REGISTER_SCRIPT(Player, speed, jump);
