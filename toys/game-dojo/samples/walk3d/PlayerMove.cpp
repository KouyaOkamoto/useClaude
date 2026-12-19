// プレイヤー: ←→ で向きを変えて、↑↓ で前後に進む（3D）
#include "engine.h"

class PlayerMove : public Behaviour {
 public:
  float speed = 4;     // 1 秒に進む距離
  float turn = 150;    // 1 秒にまわる角度（度）
  float area = 9.5f;   // 床の端。これより外へは出ない

  void start() override { nose = find("Nose"); }

  void update() override {
    // y 軸（上下の軸）のまわりにまわすと、左右を向く
    transform().rotate(0, Input::horizontal() * turn * Time::delta_time(), 0);
    // forward() は、いま向いている前の向き（長さ 1）。Input::vertical() は ↑ が -1 なので、マイナスをかける
    Vector3 p = transform().position + transform().forward() * (-Input::vertical() * speed * Time::delta_time());
    p.x = std::clamp(p.x, -area, area);
    p.z = std::clamp(p.z, -area, area);
    transform().position = p;

    // 前の小さい箱（向きの目印）を、自分の前に付いてこさせる
    if (nose) {
      nose->transform().position = transform().position + transform().forward() * 0.55f + Vector3{0, 0.1f, 0};
      nose->transform().set_euler_angles(transform().euler_angles());
    }
  }

 private:
  GameObject* nose = nullptr;
};
REGISTER_SCRIPT(PlayerMove, speed, turn, area);
