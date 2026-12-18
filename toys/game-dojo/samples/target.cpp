// 的あて: 30 秒のあいだに、出てくる的をクリック（タップ）する。小さい的ほど高得点
#include "game.h"
#include <vector>

struct Target { float x, y, r, life; };
struct Popup { float x, y, life; int points; };  // 「+20」の表示

const float LIMIT = 30;     // 制限時間（秒）
const float LIFETIME = 2;   // 的が消えるまでの秒数
std::vector<Target> targets;
std::vector<Popup> popups;
float spawn_timer = 0, time_left = LIMIT;
int score = 0, misses = 0;
bool finished = false;

void reset_game() {
  targets.clear();
  popups.clear();
  spawn_timer = 0;
  time_left = LIMIT;
  score = misses = 0;
  finished = false;
}

void update(float dt) {
  for (auto& p : popups) { p.y -= 30 * dt; p.life -= dt; }
  std::erase_if(popups, [](const Popup& p) { return p.life <= 0; });  // C++20 の書き方

  if (finished) {
    if (key_pressed(Key::Enter) || mouse_pressed()) reset_game();
    return;
  }

  time_left -= dt;
  if (time_left <= 0) {
    time_left = 0;
    finished = true;
    play_sound(Sound::Select);
    return;
  }

  spawn_timer -= dt;
  if (spawn_timer <= 0) {
    spawn_timer = 0.6f;
    float r = random_float(12, 32);
    targets.push_back({random_float(r, WIDTH - r), random_float(40 + r, HEIGHT - r), r, LIFETIME});
  }
  for (auto& t : targets) t.life -= dt;
  int before = int(targets.size());
  std::erase_if(targets, [](const Target& t) { return t.life <= 0; });
  misses += before - int(targets.size());

  if (mouse_pressed()) {
    // 上にかかれている（あとから出た）的から順に調べる
    for (int i = int(targets.size()) - 1; i >= 0; i--) {
      const Target& t = targets[i];
      float dx = mouse_x() - t.x, dy = mouse_y() - t.y;
      if (dx * dx + dy * dy <= t.r * t.r) {
        int points = int(40 - t.r);
        score += points;
        popups.push_back({t.x, t.y, 0.6f, points});
        play_sound(Sound::Coin);
        targets.erase(targets.begin() + i);
        return;
      }
    }
    beep(150, 0.08);  // はずれ
  }
}

void draw() {
  clear(rgb(240, 244, 248));
  for (auto& t : targets) {
    circle(t.x, t.y, t.r, RED);
    circle(t.x, t.y, t.r * 0.66f, WHITE);
    circle(t.x, t.y, t.r * 0.33f, RED);
    // 外側の輪が、消えるまでの時間を表す
    circle_outline(t.x, t.y, t.r + 4 + 10 * (t.life / LIFETIME), GRAY, 1);
  }
  for (auto& p : popups) text("+" + std::to_string(p.points), p.x - 12, p.y - 10, GREEN, 18);

  // 残り時間のバー
  rect(0, 0, WIDTH, 30, NAVY);
  rect(0, 26, WIDTH * (time_left / LIMIT), 4, time_left < 5 ? RED : YELLOW);
  text("スコア " + std::to_string(score), 10, 5, WHITE, 18);
  text("にがした " + std::to_string(misses), WIDTH - 120, 5, WHITE, 18);
  if (finished) {
    rect(90, 130, 300, 100, NAVY);
    text("おしまい！ スコア " + std::to_string(score), 120, 150, YELLOW, 22);
    text("クリックでもう一度", 165, 195, WHITE);
  }
}
