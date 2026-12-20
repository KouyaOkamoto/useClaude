// くるくる回る。子は親といっしょに回るので、「軌道」の空のオブジェクトを回すと、その子（惑星）が周りを回る
#include "engine.h"

class Spinner : public Behaviour {
 public:
  float speed = 60;  // 1 秒に回る角度（度）

  void update() override {
    transform().rotation += speed * Time::delta_time();  // rotation は親から見た角度
  }
};
REGISTER_SCRIPT(Spinner, speed);
