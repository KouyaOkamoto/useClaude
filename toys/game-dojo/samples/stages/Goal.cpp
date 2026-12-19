// ゴール: プレイヤーが触れたらクリア。記録して、少し待ってからステージセレクトへ
#include "engine.h"

class Goal : public Behaviour {
 public:
  int stage = 1;

  void on_trigger(GameObject* other) override {
    if (other->tag != "Player" || timer >= 0) return;
    if (GameManager* gm = GameManager::get()) gm->clear(stage);
    else if (stage > Save::get_int("cleared")) Save::set_int("cleared", stage);  // ステージのシーンを直接再生したとき
    other->set_active(false);
    Audio::play(Sound::Coin);
    if (GameObject* o = find("Message"))
      if (Label* message = o->get_component<Label>()) message->text = "ステージ " + std::to_string(stage) + " クリア！";
    timer = 0;
  }

  void update() override {
    if (timer < 0) return;
    timer += Time::delta_time();
    if (timer > 1.5f) SceneManager::load_scene("StageSelect");
  }

 private:
  float timer = -1;  // クリアしてからの秒数（まだなら -1）
};
REGISTER_SCRIPT(Goal, stage);
