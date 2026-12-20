// 残り時間（タイマー）とスコア。ゴールしたら、ゴールのカメラになめらかに切りかえる
// Patrol.cpp と Player.cpp がこのクラスを使うので、Project の Scripts ではこのファイルを先に置く（上から順に #include される）
#include "engine.h"

class GameManager : public Behaviour {
 public:
  int timeLimit = 60;  // 名前は C# 版とそろえてある

  void start() override {
    if (GameObject* o = find("Info")) info = o->get_component<Label>();
    if (GameObject* o = find("Message")) message = o->get_component<Label>();
    time = timeLimit;
    tick_timer = set_timer(1, [this] { tick(); }, true);  // 1 秒ごとに tick を呼ぶ
    show();
  }

  bool is_over() const { return over; }

  void add_score(int n) {
    score += n;
    show();
  }

  void goal() {
    if (over) return;
    if (GameObject* o = find("Goal Camera"))
      if (Camera* cam = o->get_component<Camera>()) Camera::switch_to(cam, 1.2f);  // 1.2 秒かけてゴールのカメラへ
    add_score(time * 10);
    end("ゴール！ スコア " + std::to_string(score));
  }

 private:
  int time = 0, score = 0, tick_timer = 0;
  bool over = false;
  Label* info = nullptr;
  Label* message = nullptr;

  void tick() {
    time--;
    show();
    if (time <= 0) end("時間切れ！");
  }

  void end(const std::string& text) {
    over = true;
    clear_timer(tick_timer);
    if (message) message->text = text + "\n3 秒後にもう一度";
    set_timer(3, [] { SceneManager::load_scene(SceneManager::current_scene()); });
  }

  void show() {
    if (info) info->text = "スコア " + std::to_string(score) + "   のこり " + std::to_string(time) + " 秒";
  }
};
REGISTER_SCRIPT(GameManager, timeLimit);
