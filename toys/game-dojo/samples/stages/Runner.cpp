// ステージのプレイヤー: ←→ で移動、スペース（↑・Z）でジャンプ。落ちたらステージの最初から。Esc でステージセレクトへ
#include "engine.h"

class Runner : public Behaviour {
 public:
  float speed = 180;
  float jump = 520;

  void start() override { rb = get_component<Rigidbody>(); }

  void update() override {
    rb->velocity.x = Input::horizontal() * speed;
    bool jump_key = Input::get_key_down(Key::Space) || Input::get_key_down(Key::Up) || Input::get_key_down(Key::Z);
    if (jump_key && rb->grounded()) {
      rb->velocity.y = -jump;
      Audio::play(Sound::Jump);
    }

    if (transform().position.y > Screen::HEIGHT + 60) {
      Audio::play(Sound::Hit);
      SceneManager::load_scene(SceneManager::current_scene());  // 同じシーンを読み直す = やりなおし
    }
    if (Input::get_key_down(Key::Escape)) SceneManager::load_scene("StageSelect");
  }

 private:
  Rigidbody* rb = nullptr;
};
REGISTER_SCRIPT(Runner, speed, jump);
