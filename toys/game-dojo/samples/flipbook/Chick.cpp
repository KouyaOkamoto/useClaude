// ひよこ: ←→ で歩く、スペース（↑・Z）でジャンプ。
// いまの様子（空中・歩いている・止まっている）に合わせて、Flipbook で jump・walk・idle のアニメを切りかえる。
// play は同じアニメを再生中なら何もしないので、update で毎フレーム呼んでよい
#include "engine.h"

class Chick : public Behaviour {
 public:
  float speed = 160;
  float jump = 480;

  void start() override {
    rb = get_component<Rigidbody>();
    sprite = get_component<Sprite>();
    anim = get_component<Flipbook>();
    if (GameObject* o = find("GameManager")) gm = o->get_component<GameManager>();
  }

  void update() override {
    float h = Input::horizontal();
    rb->velocity.x = h * speed;
    if (h != 0) sprite->flip_x = h < 0;  // 絵は右向き
    bool jump_key = Input::get_key_down(Key::Space) || Input::get_key_down(Key::Up) || Input::get_key_down(Key::Z);
    if (jump_key && rb->grounded()) {
      rb->velocity.y = -jump;
      Audio::play(Sound::Jump);
    }
    if (!rb->grounded()) anim->play("jump");
    else if (h != 0) anim->play("walk");
    else anim->play("idle");
  }

  void on_trigger(GameObject* other) override {
    if (other->tag != "Coin") return;
    instantiate("Sparkle", other->transform().position);  // キラッ（くり返さないアニメ。終わったら自分で消える）
    destroy(other);
    Audio::play(Sound::Coin);
    if (gm) gm->add_coin();
  }

 private:
  Rigidbody* rb = nullptr;
  Sprite* sprite = nullptr;
  Flipbook* anim = nullptr;
  GameManager* gm = nullptr;
};
REGISTER_SCRIPT(Chick, speed, jump);
