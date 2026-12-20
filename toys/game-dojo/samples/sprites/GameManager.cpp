// スコアとライフ。ライフは画面に固定した Sprite（ハート）で見せる。ダメージを受けたら、
// region（画像の中の使う範囲）を空のハートに切りかえる
// Hero.cpp がこのクラスを使うので、Project の Scripts ではこのファイルを先に置く（上から順に #include される）
#include "engine.h"

class GameManager : public Behaviour {
 public:
  void start() override {
    if (GameObject* o = find("Info")) info = o->get_component<Label>();
    if (GameObject* o = find("Message")) message = o->get_component<Label>();
    for (const char* name : {"Life", "Life (1)", "Life (2)"})
      if (GameObject* o = find(name))
        if (Sprite* s = o->get_component<Sprite>()) hearts.push_back(s);
    lives = int(hearts.size());
    left = int(find_all_with_tag("Item").size());
    show();
  }

  bool is_over() const { return over; }

  void add_score(int n) {
    score += n;
    left--;
    show();
    if (left <= 0) end("クリア！ スコア " + std::to_string(score));
  }

  void damage() {
    if (over) return;
    lives--;
    // items.png は 16 × 16 の絵が横に 4 つ（リンゴ・星・ハート・空のハート）。x = 32 がハート、48 が空のハート
    for (int i = 0; i < int(hearts.size()); i++) hearts[i]->region = Rect{i < lives ? 32.0f : 48.0f, 0, 16, 16};
    if (lives <= 0) end("ゲームオーバー");
  }

 private:
  std::vector<Sprite*> hearts;
  int lives = 0, score = 0, left = 0;
  bool over = false;
  Label* info = nullptr;
  Label* message = nullptr;

  void end(const std::string& text) {
    over = true;
    if (message) message->text = text + "\n2 秒後にもう一度";
    set_timer(2, [] { SceneManager::load_scene(SceneManager::current_scene()); });
  }

  void show() {
    if (info) info->text = "スコア " + std::to_string(score) + "   のこり " + std::to_string(left) + " こ";
  }
};
REGISTER_SCRIPT(GameManager);
