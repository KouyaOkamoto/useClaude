// コインの数とミスの数を出す。コインの数は、はじめに Items のタイルマップを 1 マスずつ調べて数える。
// ゴールしたら 3 秒後にもう一度
#include "engine.h"

class GameManager : public Behaviour {
 public:
  void start() override {
    if (GameObject* o = find("Info")) info = o->get_component<Label>();
    if (GameObject* o = find("Message")) message = o->get_component<Label>();
    if (GameObject* o = find("Items"))
      if (Tilemap* items = o->get_component<Tilemap>())
        for (int y = 0; y < items->rows(); y++)
          for (int x = 0; x < items->columns(); x++)
            if (items->get_tile(x, y) == COIN_TILE) total++;
    show();
  }

  void add_coin(int n) {
    got += n;
    show();
  }

  void miss() {
    misses++;
    show();
  }

  void goal() {
    if (finished) return;
    finished = true;
    Audio::play(Sound::Select);
    if (message) message->text = "ゴール！ コイン " + std::to_string(got) + "\n3 秒後にもう一度";
    set_timer(3, [] { SceneManager::load_scene(SceneManager::current_scene()); });
  }

 private:
  static constexpr int COIN_TILE = 16;
  int total = 0, got = 0, misses = 0;
  bool finished = false;
  Label* info = nullptr;
  Label* message = nullptr;

  void show() {
    if (info) info->text = "コイン " + std::to_string(got) + " / " + std::to_string(total) + "   ミス " + std::to_string(misses);
  }
};
REGISTER_SCRIPT(GameManager);
