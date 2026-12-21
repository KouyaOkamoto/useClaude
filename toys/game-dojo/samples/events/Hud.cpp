// 画面の表示: プレイヤー・敵・箱のイベントに登録して、HP のバー・スコア・メッセージを変える。
// Hud は「いつ HP が減ったか」を毎フレーム調べなくてよく、プレイヤーも Hud のことを知らなくてよい
#include "Player.cpp"
#include "Enemy.cpp"
#include "Crate.cpp"

class Hud : public Behaviour {
 public:
  void start() override {
    if (GameObject* o = find("HPBar")) hp_bar = o->get_component<Bar>();
    if (GameObject* o = find("Score")) score = o->get_component<Label>();
    if (GameObject* o = find("Listeners")) listeners = o->get_component<Label>();
    if (GameObject* o = find("Message")) message = o->get_component<Label>();
    if (GameObject* o = find("Player")) player = o->get_component<Player>();
    if (player) {
      player->health_changed.add(this, &Hud::show_hp);
      player->died.add(this, &Hud::on_died);
    }
    for (Enemy* e : find_all_of_type<Enemy>()) {
      e->defeated.add(this, &Hud::on_enemy_defeated);
      enemies_left++;
    }
    for (Crate* c : find_all_of_type<Crate>()) c->broken.add(this, &Hud::add_points);
    show_score();
  }

  void update() override {
    // 倒された敵は自動で外れるので、数が減っていく
    if (listeners && player) listeners->text = "Died を聞いているスクリプト " + std::to_string(player->died.count());
  }

 private:
  Bar* hp_bar = nullptr;
  Label* score = nullptr;
  Label* listeners = nullptr;
  Label* message = nullptr;
  Player* player = nullptr;
  int points = 0;
  int enemies_left = 0;

  void show_hp(int hp, int max) {
    if (hp_bar) Tween::value(hp_bar->value, float(hp) / max, 0.3f, [this](float v) { hp_bar->value = v; });
  }

  void add_points(int p) {
    points += p;
    show_score();
  }

  void on_enemy_defeated(int p) {
    add_points(p);
    enemies_left--;
    if (enemies_left == 0 && message) message->text = "クリア！";
  }

  void on_died() {
    if (message) message->text = "やられた… 2 秒後にやりなおし";
    set_timer(2, [] { SceneManager::load_scene(SceneManager::current_scene()); });
  }

  void show_score() {
    if (score) score->text = "スコア " + std::to_string(points);
  }
};
REGISTER_SCRIPT(Hud);
