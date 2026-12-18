// ボール: パドルの上で待って、スペース（クリック）で発射。跳ね返りは Rigidbody の bounciness = 1
#include "engine.h"

class Ball : public Behaviour {
 public:
  float speed = 260;
  float speedUp = 4;  // ブロックに当たるたびに速くなる（名前は C# 版とそろえてある）

  void start() override {
    rb = get_component<Rigidbody>();
    if (GameObject* o = find("GameManager")) gm = o->get_component<GameManager>();
    paddle = find("Paddle");
    ready();
  }

  void update() override {
    if (!launched) {
      // パドルの上に乗せておく
      if (paddle) transform().position = paddle->transform().position + Vector2{0, -16};
      if (Input::get_key_down(Key::Space) || Input::get_mouse_button_down()) {
        launched = true;
        rb->velocity = Vector2::from_angle(Rand::range(-120, -60)) * current;
        if (gm) gm->say("");
      }
      return;
    }

    // 横に寝すぎないようにして、速さをそろえる
    Vector2 v = rb->velocity.normalized();
    if (std::fabs(v.y) < 0.25f) v = Vector2{v.x, v.y < 0 ? -0.25f : 0.25f}.normalized();
    rb->velocity = v * current;

    if (transform().position.y > Screen::HEIGHT + 20) {
      Audio::play(Sound::Hit);
      if (!gm || gm->lose_life()) ready();
      else game_object().set_active(false);
    }
  }

  void on_collision(const Collision& collision) override {
    GameObject* other = collision.other;
    if (other->tag == "Paddle") {
      // パドルのどこに当たったかで、はね返る向きを変える（端ほど斜め）
      float half = other->get_component<Shape>()->size.x * other->transform().scale.x / 2;
      float offset = std::clamp((transform().position.x - other->transform().position.x) / half, -1.0f, 1.0f);
      rb->velocity = Vector2::from_angle(-90 + offset * 60) * current;
      Audio::play(Sound::Select);
    } else if (other->tag == "Brick") {
      current += speedUp;
    }
  }

 private:
  Rigidbody* rb = nullptr;
  GameManager* gm = nullptr;
  GameObject* paddle = nullptr;
  bool launched = false;
  float current = 0;

  void ready() {
    launched = false;
    current = speed;
    rb->velocity = Vector2::zero();
    if (gm) gm->say("スペースかクリックで発射");
  }
};
REGISTER_SCRIPT(Ball, speed, speedUp);
