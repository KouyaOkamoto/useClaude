// BGM を鳴らす。Z で止める・鳴らす、X で音量を変える。下に BGM と噴水までの距離を出す
#include "engine.h"

class GameManager : public Behaviour {
 public:
  void start() override {
    if (GameObject* s = find("Status")) status = s->get_component<Label>();
    player = find("Player");
    fountain = find("Fountain");
    // くり返し鳴る BGM。シーンを切りかえても続く
    Audio::play_music("bgm", VOLUMES[level]);
  }

  void update() override {
    if (Input::get_key_down(Key::Z)) {
      if (Audio::music().empty()) Audio::play_music("bgm", VOLUMES[level]);
      else Audio::stop_music(1);  // 1 秒かけて小さくして止める
    }
    if (Input::get_key_down(Key::X)) {
      level = (level + 1) % 3;
      Audio::set_music_volume(VOLUMES[level]);
    }
    if (!status || !player || !fountain) return;
    std::string music = Audio::music().empty() ? "止めている"
        : Audio::music() + "（音量 " + std::to_string(int(std::round(Audio::music_volume() * 100))) + "%）";
    float d = (player->transform().position - fountain->transform().position).length();
    status->text = "BGM: " + music + "   噴水まで " + std::to_string(int(std::round(d)));
  }

 private:
  static constexpr float VOLUMES[3] = {0.6f, 0.3f, 1.0f};
  int level = 0;
  Label* status = nullptr;
  GameObject* player = nullptr;
  GameObject* fountain = nullptr;
};
REGISTER_SCRIPT(GameManager);
