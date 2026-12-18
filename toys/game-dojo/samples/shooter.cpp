// シューティング: ←→ で移動、Z（またはスペース）で弾を撃つ。敵にぶつかったらゲームオーバー
// マウス・タッチなら、押している間その位置へ動いて自動で撃つ
#include "game.h"
#include <algorithm>
#include <cmath>
#include <vector>

struct Bullet { float x, y; };
struct Enemy { float x, y, vx, vy; bool dead; };
struct Spark { float x, y, vx, vy, life; };  // 爆発の火花
struct Star { float x, y, speed; };          // 背景の星

float player_x = WIDTH / 2;
const float PLAYER_Y = HEIGHT - 40;
std::vector<Bullet> bullets;
std::vector<Enemy> enemies;
std::vector<Spark> sparks;
std::vector<Star> stars;
float shot_cool = 0;    // 次に撃てるまでの秒数
float spawn_timer = 0;  // 次の敵が出るまでの秒数
float play_time = 0;
int score = 0;
bool game_over = false;

void reset_game() {
  bullets.clear();
  enemies.clear();
  sparks.clear();
  player_x = WIDTH / 2;
  play_time = 0;
  score = 0;
  game_over = false;
}

void setup() {
  for (int i = 0; i < 60; i++) stars.push_back({random_float(0, WIDTH), random_float(0, HEIGHT), random_float(20, 80)});
  reset_game();
}

void explode(float x, float y) {
  for (int i = 0; i < 16; i++) {
    float a = random_float(0, 6.2832f), s = random_float(40, 160);
    sparks.push_back({x, y, std::cos(a) * s, std::sin(a) * s, random_float(0.3f, 0.7f)});
  }
}

void update(float dt) {
  for (auto& s : stars) {
    s.y += s.speed * dt;
    if (s.y > HEIGHT) { s.y = 0; s.x = random_float(0, WIDTH); }
  }
  for (auto& p : sparks) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  // 条件に合うものを vector からまとめて消す（erase と remove_if の組み合わせ）
  sparks.erase(std::remove_if(sparks.begin(), sparks.end(), [](const Spark& p) { return p.life <= 0; }), sparks.end());

  if (game_over) {
    if (key_pressed(Key::Enter) || key_pressed(Key::Space) || mouse_pressed()) reset_game();
    return;
  }
  play_time += dt;

  // 自機
  bool shooting = key_down(Key::Z) || key_down(Key::Space);
  if (key_down(Key::Left)) player_x -= 260 * dt;
  if (key_down(Key::Right)) player_x += 260 * dt;
  if (mouse_down()) {
    player_x += std::clamp(mouse_x() - player_x, -300 * dt, 300 * dt);
    shooting = true;
  }
  player_x = std::clamp(player_x, 12.0f, WIDTH - 12.0f);

  shot_cool -= dt;
  if (shooting && shot_cool <= 0) {
    bullets.push_back({player_x, PLAYER_Y - 12});
    shot_cool = 0.15f;
    play_sound(Sound::Shoot);
  }
  for (auto& b : bullets) b.y -= 420 * dt;

  // 敵が出てくる間隔は、時間がたつほど短くなる
  spawn_timer -= dt;
  if (spawn_timer <= 0) {
    spawn_timer = std::max(0.25f, 1.0f - play_time * 0.02f);
    enemies.push_back({random_float(20, WIDTH - 20), -20, random_float(-60, 60), random_float(60, 110) + play_time * 2, false});
  }
  for (auto& e : enemies) {
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    if (e.x < 14 || e.x > WIDTH - 14) e.vx = -e.vx;
  }

  // 弾と敵の当たり判定（円どうし）
  for (auto& b : bullets) {
    for (auto& e : enemies) {
      if (e.dead) continue;
      float dx = b.x - e.x, dy = b.y - e.y;
      if (dx * dx + dy * dy < 14 * 14) {
        e.dead = true;
        b.y = -100;  // 弾も消す（画面の外に出して、下でまとめて消える）
        score += 100;
        explode(e.x, e.y);
        play_sound(Sound::Explode);
        break;
      }
    }
  }
  // 自機と敵
  for (auto& e : enemies) {
    float dx = player_x - e.x, dy = PLAYER_Y - e.y;
    if (!e.dead && dx * dx + dy * dy < 18 * 18) {
      game_over = true;
      explode(player_x, PLAYER_Y);
      play_sound(Sound::Hit);
    }
  }

  bullets.erase(std::remove_if(bullets.begin(), bullets.end(), [](const Bullet& b) { return b.y < -10; }), bullets.end());
  enemies.erase(std::remove_if(enemies.begin(), enemies.end(), [](const Enemy& e) { return e.dead || e.y > HEIGHT + 20; }), enemies.end());
}

void draw() {
  clear(rgb(8, 8, 24));
  for (auto& s : stars) rect(s.x, s.y, 2, 2, s.speed > 50 ? WHITE : GRAY);
  for (auto& b : bullets) rect(b.x - 2, b.y - 6, 4, 12, YELLOW);
  for (auto& e : enemies) {
    circle(e.x, e.y, 12, PURPLE);
    circle(e.x - 4, e.y - 2, 3, WHITE);
    circle(e.x + 4, e.y - 2, 3, WHITE);
  }
  for (auto& p : sparks) circle(p.x, p.y, 2 + p.life * 3, p.life > 0.3f ? YELLOW : ORANGE);
  if (!game_over) {
    // 自機（四角と線で作る）
    rect(player_x - 4, PLAYER_Y - 12, 8, 20, SKYBLUE);
    rect(player_x - 12, PLAYER_Y, 24, 8, BLUE);
    line(player_x - 12, PLAYER_Y + 8, player_x - 16, PLAYER_Y + 14, SKYBLUE, 2);
    line(player_x + 12, PLAYER_Y + 8, player_x + 16, PLAYER_Y + 14, SKYBLUE, 2);
  }
  text("スコア " + std::to_string(score), 10, 10, WHITE, 18);
  if (game_over) text("ゲームオーバー  Enter でもう一度", 100, 170, RED, 22);
}
