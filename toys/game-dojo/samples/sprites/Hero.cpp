// 主人公: ←→ で移動、スペース（↑・Z）でジャンプ。絵は右向きにかいてあるので、左に進むときは flip_x で反転する。
// 敵（Enemy レイヤー。Player とは「重なるだけ」の組）にふれるとライフが減って、少しのあいだ color で赤く点滅する
#include "engine.h"

class Hero : public Behaviour {
 public:
  float speed = 180;
  float jump = 520;

  void start() override {
    rb = get_component<Rigidbody>();
    sprite = get_component<Sprite>();
    if (GameObject* o = find("GameManager")) gm = o->get_component<GameManager>();
  }

  void update() override {
    if (gm && gm->is_over()) {
      rb->velocity.x = 0;
      return;
    }
    if (knocked) return;  // はじき飛ばされている間は動かせない
    float h = Input::horizontal();
    rb->velocity.x = h * speed;
    if (h != 0) sprite->flip_x = h < 0;  // 止まったときは、最後に進んだ向きのまま
    bool jump_key = Input::get_key_down(Key::Space) || Input::get_key_down(Key::Up) || Input::get_key_down(Key::Z);
    if (jump_key && rb->grounded()) {
      rb->velocity.y = -jump;
      Audio::play(Sound::Jump);
    }
  }

  void on_trigger(GameObject* other) override {
    if (other->tag == "Item") {
      Item* item = other->get_component<Item>();
      int points = item ? item->points() : 0;
      destroy(other);
      Audio::play(Sound::Coin);
      if (gm) gm->add_score(points);
    } else if (other->tag == "Enemy" && !hurt) {
      hurt_by(other);
    }
  }

 private:
  Rigidbody* rb = nullptr;
  Sprite* sprite = nullptr;
  GameManager* gm = nullptr;
  bool hurt = false, knocked = false;
  int blink = 0;

  void hurt_by(GameObject* enemy) {
    hurt = knocked = true;
    if (gm) gm->damage();
    Audio::play(Sound::Hit);
    float dir = transform().position.x < enemy->transform().position.x ? -1 : 1;
    rb->velocity = Vector2{dir * 160, -280};                 // 敵と反対の向きにはじく
    blink = set_timer(0.1f, [this] { this->blink_once(); }, true);  // 0.1 秒ごとに色を切りかえる
    set_timer(0.3f, [this] { knocked = false; });
    set_timer(1.2f, [this] { end_hurt(); });  // 1.2 秒は、ふれてもライフが減らない
  }

  void blink_once() {
    // color は絵にかける色。白ならそのまま、赤なら赤っぽくなる
    sprite->color = sprite->color == WHITE ? RED : WHITE;
  }

  void end_hurt() {
    clear_timer(blink);
    sprite->color = WHITE;
    hurt = false;
  }
};
REGISTER_SCRIPT(Hero, speed, jump);
