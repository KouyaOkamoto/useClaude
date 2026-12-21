// タイトル: いちばん長く生きのこった時間（Save の best）を見せる。
// Tween で、題名を上から落とし（はねる）、スタートのボタンを大きく・小さくくり返す
#include "engine.h"

class Title : public Behaviour {
 public:
  void start() override {
    float best = Save::get_float("best");
    if (Label* label = get_component<Label>()) label->text = best > 0 ? "ベスト " + seconds(best) + " 秒" : "ベスト --";

    if (GameObject* title = find("TitleText")) {
      Vector3 to = title->transform().position;
      title->transform().position = to + Vector3(0, -120, 0);  // 画面の上の外から
      Tween::move(title, to, 0.9f, Ease::OutBounce);
    }
    if (GameObject* button = find("StartButton"))
      Tween::scale(button, {1.08f, 1.08f, 1}, 0.6f, Ease::InOutQuad).delay(0.9f).loop(-1, true);  // 行って戻るをずっと
  }
};
REGISTER_SCRIPT(Title);
