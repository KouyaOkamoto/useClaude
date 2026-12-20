// 主人公: ←→ で歩く、スペース（↑・Z）でジャンプ。地面は Ground のタイルマップ（当たり判定あり）。
// タイルマップを読む・書きかえるところ:
//   - 頭でブロックを叩いたら（Ground と、下向きにぶつかった）、頭の上のマスを world_to_cell で調べて、
//     レンガは set_tile で消す・ボーナスは使ったブロックに取りかえる
//   - 毎フレーム、体の真ん中にある Items のタイル（当たり判定なし）を get_tile_at で調べて、
//     コイン・宝石なら消して数える・トゲなら最初の場所にもどる
#include "engine.h"

class Player : public Behaviour {
 public:
  float speed = 150;
  float jump = 430;

  void start() override {
    rb = get_component<Rigidbody>();
    sprite = get_component<Sprite>();
    if (GameObject* o = find("Ground")) ground = o->get_component<Tilemap>();
    if (GameObject* o = find("Items")) items = o->get_component<Tilemap>();
    if (GameObject* o = find("GameManager")) gm = o->get_component<GameManager>();
    start_pos = transform().position;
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
    // 絵はタイルセットのいちばん下の段: 立つ（x 0）・跳ぶ（16）・歩く（32。0 と交互に）
    bool step = h != 0 && int(Time::elapsed() * 8) % 2 == 1;
    sprite->region = Rect{!rb->grounded() ? 16.0f : step ? 32.0f : 0.0f, 48, 16, 16};

    Vector3 p = transform().position;
    int tile = items ? items->get_tile_at(p) : -1;
    if (tile == COIN || tile == GEM) {
      items->set_tile_at(p, -1);
      Audio::play(Sound::Coin);
      if (gm) gm->add_coin(tile == GEM ? 5 : 1);
    } else if (tile == SPIKE || p.y > 420) {
      respawn();  // トゲか、穴に落ちた
    }
  }

  void on_collision(const Collision& collision) override {
    // normal は相手からこちらへの向き。下向き（+y）なら、下から頭をぶつけた
    if (collision.other->name != "Ground" || collision.normal.y < 0.5f || !ground) return;
    Vector2 cell = ground->world_to_cell(transform().position + Vector2{0, -12});
    int x = int(cell.x), y = int(cell.y);
    int tile = ground->get_tile(x, y);
    if (tile == BRICK) {
      ground->set_tile(x, y, -1);
      Audio::play(Sound::Explode);
    } else if (tile == BONUS) {
      ground->set_tile(x, y, USED);
      Audio::play(Sound::Coin);
      if (gm) gm->add_coin(1);
    }
  }

  void on_trigger(GameObject* other) override {
    if (other->name == "Goal" && gm) gm->goal();
  }

 private:
  // タイルの番号（タイルセットの左上から 0, 1, 2…）
  static constexpr int BRICK = 4, BONUS = 5, USED = 6, COIN = 16, SPIKE = 17, GEM = 22;
  Rigidbody* rb = nullptr;
  Sprite* sprite = nullptr;
  Tilemap* ground = nullptr;
  Tilemap* items = nullptr;
  GameManager* gm = nullptr;
  Vector3 start_pos;

  void respawn() {
    transform().position = start_pos;
    rb->velocity = Vector3{};
    Audio::play(Sound::Hit);
    if (gm) gm->miss();
  }
};
REGISTER_SCRIPT(Player, speed, jump);
