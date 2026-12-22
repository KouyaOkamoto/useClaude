// 扉: 触れているときに ↓ を押すと、scene の部屋の door という名前の PlayerStart へ行く。
// 扉には PlayerStart も付けてあるので、向こうの扉から出てくる
#include "engine.h"

class Door : public Behaviour {
 public:
  std::string scene = "Cave";
  std::string door = "FieldDoor";

  void on_trigger(GameObject* other) override { if (other == GameMode::player()) near_ = true; }
  void on_trigger_exit(GameObject* other) override { if (other == GameMode::player() || !GameMode::player()) near_ = false; }

  void update() override {
    get_component<Shape>()->color = near_ ? Color(0xf59e0b) : Color(0x92400e);
    if (!near_ || !(Input::get_key_down(Key::Down) || Input::get_key_down(Key::S) || Input::get_key_down(Key::PadDown))) return;
    Audio::play(Sound::Select);
    SceneManager::load_scene(scene, door);
  }

 private:
  bool near_ = false;
};
REGISTER_SCRIPT(Door, scene, door);
