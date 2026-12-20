// ボタンを押したとき（Button コンポーネントが on_click を呼ぶ）。command でやることを決める（インスペクターで変えられる）
//   start・retry: ゲームを始める / title: タイトルへ / pause: 一時停止 / resume: つづける
#include "engine.h"

class MenuButton : public Behaviour {
 public:
  std::string command = "start";

  void on_click() override {
    Audio::play(Sound::Select);
    if (command == "start" || command == "retry") SceneManager::load_scene("Game");
    else if (command == "title") SceneManager::load_scene("Title");
    else if (command == "pause") { if (Game* g = Game::get()) g->set_paused(true); }
    else if (command == "resume") { if (Game* g = Game::get()) g->set_paused(false); }
    else Debug::log("MenuButton: 知らない command「" + command + "」");
  }
};
REGISTER_SCRIPT(MenuButton, command);
