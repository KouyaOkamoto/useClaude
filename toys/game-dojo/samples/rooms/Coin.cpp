// コイン: 取ったことを Rules に覚えてもらう（部屋にもどっても、また出てこない）
#include "engine.h"

class Coin : public Behaviour {
 public:
  void start() override {
    if (Rules::get() && Rules::get()->is_taken(id())) destroy(&game_object());
  }

  void on_trigger(GameObject* other) override {
    if (other != GameMode::player()) return;
    if (Rules::get()) Rules::get()->take(id());
    Audio::play(Sound::Coin);
    destroy(&game_object());
  }

 private:
  std::string id() { return SceneManager::current_scene() + "/" + game_object().name; }
};
REGISTER_SCRIPT(Coin);
