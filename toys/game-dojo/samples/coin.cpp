// はじめの一歩: 四角を矢印キーで動かして、コインを集める
#include "game.h"
#include <algorithm>  // std::clamp

// プレイヤー（四角）の中心
float px = WIDTH / 2, py = HEIGHT / 2;
const float SIZE = 24;

// コインの中心とスコア
float cx, cy;
int score = 0;

void place_coin() {
  cx = random_float(20, WIDTH - 20);
  cy = random_float(50, HEIGHT - 20);
}

void setup() {
  place_coin();
}

void update(float dt) {
  const float speed = 180;  // 1 秒に進むピクセル数。dt をかけると、速いパソコンでも遅いパソコンでも同じ速さになる
  if (key_down(Key::Left))  px -= speed * dt;
  if (key_down(Key::Right)) px += speed * dt;
  if (key_down(Key::Up))    py -= speed * dt;
  if (key_down(Key::Down))  py += speed * dt;

  // 画面の外に出ないようにする
  px = std::clamp(px, SIZE / 2, WIDTH - SIZE / 2);
  py = std::clamp(py, SIZE / 2, HEIGHT - SIZE / 2);

  // コインにふれたか（中心どうしの距離で調べる）
  float dx = px - cx, dy = py - cy;
  if (dx * dx + dy * dy < 22 * 22) {
    score++;
    play_sound(Sound::Coin);
    place_coin();
  }
}

void draw() {
  clear(NAVY);
  circle(cx, cy, 10, YELLOW);
  circle_outline(cx, cy, 10, ORANGE, 2);
  rect(px - SIZE / 2, py - SIZE / 2, SIZE, SIZE, SKYBLUE);
  text("スコア: " + std::to_string(score), 10, 10, WHITE, 20);
  text("矢印キーで動かす", 10, HEIGHT - 26, GRAY);
}
