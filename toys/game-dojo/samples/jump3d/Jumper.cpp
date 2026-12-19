// プレイヤー: ←→↑↓ で歩いて、スペースでジャンプ。Rigidbody と Collider があるので、床に乗り・壁に止められる
#include "engine.h"

class Jumper : public Behaviour {
 public:
  float speed = 5;   // 歩く速さ（メートル/秒）
  float jump = 9;    // ジャンプした瞬間の上向きの速さ
  float fallY = -6;  // ここより下に落ちたら、シーンを読み直してやりなおし

  void start() override { rb = get_component<Rigidbody>(); }

  void update() override {
    if (!rb) return;
    // ↑ で奥（+z）、→ で右（+x）。ななめでも速くならないように長さを 1 までにする
    Vector3 move{Input::horizontal(), 0, -Input::vertical()};
    if (move.length() > 1) move = move.normalized();
    // 上下の速さ（重力とジャンプ）はそのままにして、横の速さだけ決める
    rb->velocity = Vector3{move.x * speed, rb->velocity.y, move.z * speed};
    // 進む向きを向く（y 軸のまわりの回転。奥が 0 度、右が 90 度）
    if (move.length() > 0.1f) transform().set_euler_angles({0, std::atan2(move.x, move.z) * 180 / 3.14159265f, 0});
    // grounded(): 何かの上に乗っているときだけジャンプできる
    if (Input::get_key_down(Key::Space) && rb->grounded()) {
      rb->velocity.y = jump;
      Audio::play(Sound::Jump);
    }
    if (transform().position.y < fallY) SceneManager::load_scene(SceneManager::current_scene());
  }

 private:
  Rigidbody* rb = nullptr;
};
REGISTER_SCRIPT(Jumper, speed, jump, fallY);
