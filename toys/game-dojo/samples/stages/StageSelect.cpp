// ステージセレクト: ←→ でえらんで、スペースかエンターで始める。まだ開いていないステージはえらべない
#include "engine.h"

class StageSelect : public Behaviour {
 public:
  int stageCount = 3;

  void start() override {
    gm = GameManager::get();
    cursor = std::clamp(Save::get_int("last", 1), 1, stageCount);  // 前に遊んだステージから
    if (!unlocked(cursor)) cursor = 1;
  }

  void update() override {
    int dx = int(Input::get_key_down(Key::Right) || Input::get_key_down(Key::D)) -
             int(Input::get_key_down(Key::Left) || Input::get_key_down(Key::A));
    if (dx != 0) {
      int next = cursor + dx;
      if (next >= 1 && next <= stageCount && unlocked(next)) {
        cursor = next;
        Audio::play(Sound::Select);
      } else {
        Audio::beep(140, 0.08f);
      }
    }
    if (Input::get_key_down(Key::Space) || Input::get_key_down(Key::Enter)) {
      Save::set_int("last", cursor);
      SceneManager::load_scene("Stage" + std::to_string(cursor));
    }

    // 見た目は毎フレームかきなおす（再生中に GameManager の値を変えても、すぐに変わる）
    for (int i = 1; i <= stageCount; i++) {
      bool open = unlocked(i);
      bool done = gm && i <= gm->cleared;
      if (GameObject* o = find("Button" + std::to_string(i)))
        if (Shape* box = o->get_component<Shape>())
          box->color = !open ? DARKGRAY : i == cursor ? ORANGE : done ? GREEN : BLUE;
      if (GameObject* o = find("ButtonText" + std::to_string(i)))
        if (Label* text = o->get_component<Label>())
          text->text = !open ? "カギ" : done ? std::to_string(i) + " ★" : std::to_string(i);
    }
    GameObject* c = find("Cursor");
    GameObject* b = find("Button" + std::to_string(cursor));
    if (c && b) c->transform().position = b->transform().position + Vector2(0, 52);
    if (GameObject* o = find("Progress"))
      if (Label* progress = o->get_component<Label>())
        progress->text = "クリア " + std::to_string(gm ? gm->cleared : 0) + " / " + std::to_string(stageCount);
  }

 private:
  int cursor = 1;
  GameManager* gm = nullptr;

  bool unlocked(int stage) const { return !gm || gm->is_unlocked(stage); }
};
REGISTER_SCRIPT(StageSelect, stageCount);
