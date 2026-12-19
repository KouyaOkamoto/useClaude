// スコアの表示（2D の Label。3D のプロジェクトでも、画面に重ねてかかれる）
#include "engine.h"

class ScoreBoard : public Behaviour {
 public:
  void start() override {
    total = int(find_all_with_tag("Coin").size());
    show();
  }

  // コインを拾ったら Coin から呼ばれる
  void add(int n) {
    got += n;
    show();
  }

  // ゴールしたら Goal から呼ばれる
  void finish() {
    goal = true;
    show();
    Debug::log("ゴール！ コイン " + std::to_string(got) + " / " + std::to_string(total));
  }

 private:
  int got = 0;
  int total = 0;
  bool goal = false;

  void show() {
    if (auto* label = get_component<Label>())
      label->text = std::string(goal ? "ゴール！ " : "") + "コイン " + std::to_string(got) + " / " + std::to_string(total);
  }
};
REGISTER_SCRIPT(ScoreBoard);
