// タイトル: いちばん長く生きのこった時間（Save の best）を見せる
#include "engine.h"

class Title : public Behaviour {
 public:
  void start() override {
    float best = Save::get_float("best");
    if (Label* label = get_component<Label>()) label->text = best > 0 ? "ベスト " + seconds(best) + " 秒" : "ベスト --";
  }
};
REGISTER_SCRIPT(Title);
