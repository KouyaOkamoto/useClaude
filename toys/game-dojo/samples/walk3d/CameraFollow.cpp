// カメラ: target（名前）の後ろの、少し高い所から追いかける
#include "engine.h"

class CameraFollow : public Behaviour {
 public:
  std::string target = "Player";
  float distance = 7;  // どれだけ後ろか
  float height = 4;    // どれだけ高いか
  float smooth = 5;    // 大きいほど、すぐに追いつく

  void start() override {
    t = find(target);
    if (t) transform().position = goal();
  }

  void update() override {
    if (!t) return;
    // 行きたい所へ、少しずつ近づく（急に動かないように）
    transform().position = Vector3::lerp(transform().position, goal(), smooth * Time::delta_time());
    transform().look_at(t->transform().position + Vector3{0, 0.5f, 0});
  }

 private:
  GameObject* t = nullptr;

  // target の向きの、後ろで上
  Vector3 goal() { return t->transform().position - t->transform().forward() * distance + Vector3{0, height, 0}; }
};
REGISTER_SCRIPT(CameraFollow, target, distance, height, smooth);
