// カメラ: target（名前）の後ろ上の、決まった位置から追いかけて、target を見る
#include "engine.h"

class FollowCamera : public Behaviour {
 public:
  std::string target = "Player";
  Vector3 offset{0, 5, -8};  // target から見たカメラの位置
  float smooth = 4;          // 大きいほど、すぐに追いつく

  void start() override {
    t = find(target);
    if (t) transform().position = t->transform().position + offset;
  }

  void update() override {
    if (!t) return;
    transform().position = Vector3::lerp(transform().position, t->transform().position + offset, smooth * Time::delta_time());
    transform().look_at(t->transform().position);
  }

 private:
  GameObject* t = nullptr;
};
REGISTER_SCRIPT(FollowCamera, target, offset, smooth);
