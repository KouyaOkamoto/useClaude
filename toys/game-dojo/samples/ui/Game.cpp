// ゲームの進行: ボールを降らせる・HP をバー（Bar）で見せる・時間のスコア・一時停止とゲームオーバーのパネル
// パネル（PausePanel・OverPanel）は、はじめは無効にしてある。active を true にすると、子のボタンごと出てくる
// Tween: HP のバーはなめらかに減らし、パネルは上からすべりこませる
#include "engine.h"
#include <cstdio>

// 秒数を「12.3」の形の文字にする
inline std::string seconds(float t) {
  char buf[32];
  std::snprintf(buf, sizeof buf, "%.1f", double(t));
  return buf;
}

class Game : public Behaviour {
 public:
  int maxHp = 5;
  float interval = 0.5f;  // ボールを降らせる間かく（秒）

  bool paused() const { return paused_; }
  bool over() const { return over_; }

  void start() override {
    hp = maxHp;
    if (GameObject* o = find("HPBar")) hpBar = o->get_component<Bar>();
    if (GameObject* o = find("Score")) score = o->get_component<Label>();
    pausePanel = find("PausePanel");
    overPanel = find("OverPanel");
    if (GameObject* o = find("PauseButton")) pauseButton = o->get_component<Button>();
    set_timer(interval, [this] { spawn(); }, true);
    if (hpBar) hpBar->value = 1;
    show_hp();
  }

  void update() override {
    if (Input::get_key_down(Key::Escape) && !over_) set_paused(!paused_);  // Esc でも一時停止
    if (paused_ || over_) return;
    time += Time::delta_time();
    if (score) score->text = seconds(time) + " 秒";
  }

  // Player から呼ばれる
  void damage() {
    if (over_) return;
    hp--;
    Audio::play(Sound::Hit);
    show_hp();
    if (hp <= 0) game_over();
  }

  // MenuButton（一時停止のボタン・つづける）と Esc から呼ばれる
  void set_paused(bool p) {
    if (over_) return;
    paused_ = p;
    if (pausePanel) {
      pausePanel->set_active(p);
      if (p) slide_in(pausePanel, Ease::OutBack);
    }
    // ボールを無効にすると、その場で止まる（速さもそのまま残る）
    for (GameObject* b : find_all_with_tag("Ball")) b->set_active(!p);
  }

  static Game* get() {
    GameObject* o = find_with_tag("GameController");
    return o ? o->get_component<Game>() : nullptr;
  }

 private:
  int hp = 0;
  float time = 0;
  bool paused_ = false, over_ = false;
  Bar* hpBar = nullptr;
  Label* score = nullptr;
  GameObject* pausePanel = nullptr;
  GameObject* overPanel = nullptr;
  Button* pauseButton = nullptr;

  void spawn() {
    if (paused_ || over_) return;
    instantiate("Ball", Vector2(Rand::range(16, Screen::WIDTH - 16), -12));
  }

  void show_hp() {
    if (!hpBar) return;
    Bar* bar = hpBar;
    Tween::value(bar->value, float(hp) / maxHp, 0.35f, [bar](float v) { bar->value = v; });  // 0〜1 へ、なめらかに
    hpBar->fill_color = hp <= 2 ? RED : Color(34, 197, 94);  // 少なくなったら赤
  }

  void game_over() {
    over_ = true;
    Audio::play(Sound::Explode);
    for (GameObject* b : find_all_with_tag("Ball")) b->set_active(false);
    if (pauseButton) pauseButton->interactable = false;  // もう押せない（灰色になる）
    float best = Save::get_float("best");
    if (time > best) Save::set_float("best", time);
    if (overPanel)
      if (Transform* t = overPanel->transform().find("Result"))  // パネルの子から探す
        if (Label* label = t->game_object().get_component<Label>())
          label->text = time > best ? seconds(time) + " 秒（ベスト更新！）" : seconds(time) + " 秒（ベスト " + seconds(best) + " 秒）";
    if (overPanel) {
      overPanel->set_active(true);
      slide_in(overPanel, Ease::OutBounce);
    }
  }

  // パネルを画面の上の外に置いて、もとの位置まで Tween で動かす
  static void slide_in(GameObject* panel, Ease ease) {
    Vector3 to{0, 5, 0};  // シーンで置いた位置（アンカーは真ん中）
    panel->transform().position = to + Vector3(0, float(-Screen::HEIGHT), 0);
    Tween::move(panel, to, 0.45f, ease);
  }
};
REGISTER_SCRIPT(Game, maxHp, interval);
