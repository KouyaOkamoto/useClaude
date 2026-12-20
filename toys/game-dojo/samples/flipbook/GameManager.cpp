// 集めたコインを数える。全部集めたら 3 秒後にもう一度
// Chick.cpp がこのクラスを使うので、Project の Scripts ではこのファイルを先に置く（上から順に #include される）
#include "engine.h"

class GameManager : public Behaviour {
 public:
  void start() override {
    if (GameObject* o = find("Info")) info = o->get_component<Label>();
    if (GameObject* o = find("Message")) message = o->get_component<Label>();
    total = int(find_all_with_tag("Coin").size());
    show();
  }

  void add_coin() {
    got++;
    show();
    if (got < total) return;
    if (message) message->text = "ぜんぶ集めた！\n3 秒後にもう一度";
    set_timer(3, [] { SceneManager::load_scene(SceneManager::current_scene()); });
  }

 private:
  int total = 0, got = 0;
  Label* info = nullptr;
  Label* message = nullptr;

  void show() {
    if (info) info->text = "コイン " + std::to_string(got) + " / " + std::to_string(total);
  }
};
REGISTER_SCRIPT(GameManager);
