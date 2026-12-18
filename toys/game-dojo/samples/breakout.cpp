// ブロック崩し: ←→ キー（またはマウス・タッチ）でバーを動かし、ボールでブロックを全部こわす
#include "game.h"
#include <algorithm>
#include <cmath>

// ---- ブロック ----
const int COLS = 10, ROWS = 5;
const float BW = 42, BH = 16, GAP = 4, TOP = 50;
bool alive[ROWS][COLS];
const Color ROW_COLORS[ROWS] = {RED, ORANGE, YELLOW, GREEN, SKYBLUE};

float block_x(int c) { return (WIDTH - (COLS * BW + (COLS - 1) * GAP)) / 2 + c * (BW + GAP); }
float block_y(int r) { return TOP + r * (BH + GAP); }

// ---- バーとボール ----
float bar_x = WIDTH / 2;  // バーの中心
const float BAR_W = 70, BAR_H = 10, BAR_Y = HEIGHT - 30;
float bx, by, vx, vy;     // ボールの中心と速さ（1 秒に進むピクセル数）
const float R = 6;
bool launched = false;

int lives = 3, score = 0, left = 0;
enum class State { Play, Clear, Over };
State state = State::Play;

void reset_ball() {
  launched = false;
  vx = vy = 0;
}

void reset_game() {
  for (auto& row : alive)
    for (bool& b : row) b = true;
  left = ROWS * COLS;
  lives = 3;
  score = 0;
  state = State::Play;
  reset_ball();
}

void setup() { reset_game(); }

// 円（ボール）と四角がかさなっているか: 四角の中でいちばん円の中心に近い点までの距離で調べる
bool hit_rect(float x, float y, float w, float h) {
  float nx = std::clamp(bx, x, x + w), ny = std::clamp(by, y, y + h);
  float dx = bx - nx, dy = by - ny;
  return dx * dx + dy * dy < R * R;
}

void update(float dt) {
  if (state != State::Play) {
    if (key_pressed(Key::Enter) || key_pressed(Key::Space) || mouse_pressed()) reset_game();
    return;
  }

  if (key_down(Key::Left)) bar_x -= 320 * dt;
  if (key_down(Key::Right)) bar_x += 320 * dt;
  if (mouse_down()) bar_x = mouse_x();
  bar_x = std::clamp(bar_x, BAR_W / 2, WIDTH - BAR_W / 2);

  if (!launched) {  // バーの上に乗せておく
    bx = bar_x;
    by = BAR_Y - R;
    if (key_pressed(Key::Space) || key_pressed(Key::Up) || mouse_pressed()) {
      launched = true;
      vx = random_float(-150, 150);
      vy = -260;
      play_sound(Sound::Select);
    }
    return;
  }

  float old_x = bx;
  bx += vx * dt;
  by += vy * dt;

  // 壁で跳ね返る
  if (bx < R) { bx = R; vx = -vx; }
  if (bx > WIDTH - R) { bx = WIDTH - R; vx = -vx; }
  if (by < R) { by = R; vy = -vy; }

  // バーで跳ね返る。当たった場所が端に近いほど、横向きに飛ぶ
  if (vy > 0 && hit_rect(bar_x - BAR_W / 2, BAR_Y, BAR_W, BAR_H)) {
    float t = std::clamp((bx - bar_x) / (BAR_W / 2), -1.0f, 1.0f);
    float speed = std::min(std::hypot(vx, vy) * 1.03f, 480.0f);  // 少しずつ速くなる
    vx = speed * 0.8f * t;
    vy = -std::sqrt(speed * speed - vx * vx);
    by = BAR_Y - R;
    beep(440, 0.05);
  }

  // ブロック（1 フレームに 1 つまで）
  for (int r = 0; r < ROWS; r++) {
    for (int c = 0; c < COLS; c++) {
      if (!alive[r][c]) continue;
      float x = block_x(c), y = block_y(r);
      if (!hit_rect(x, y, BW, BH)) continue;
      alive[r][c] = false;
      left--;
      score += 10 * (ROWS - r);
      play_sound(Sound::Hit);
      // 前のフレームでブロックの横にいたなら左右に、そうでなければ上下に跳ね返る
      if (old_x < x || old_x > x + BW) vx = -vx;
      else vy = -vy;
      if (left == 0) { state = State::Clear; play_sound(Sound::Coin); }
      return;
    }
  }

  // 下に落ちた
  if (by > HEIGHT + R) {
    lives--;
    play_sound(Sound::Explode);
    if (lives == 0) state = State::Over;
    else reset_ball();
  }
}

void draw() {
  clear(rgb(15, 23, 42));
  for (int r = 0; r < ROWS; r++)
    for (int c = 0; c < COLS; c++)
      if (alive[r][c]) rect(block_x(c), block_y(r), BW, BH, ROW_COLORS[r]);

  rect(bar_x - BAR_W / 2, BAR_Y, BAR_W, BAR_H, WHITE);
  circle(bx, by, R, YELLOW);

  text("スコア " + std::to_string(score), 10, 10, WHITE, 18);
  text("のこり " + std::to_string(lives), WIDTH - 90, 10, WHITE, 18);
  if (!launched && state == State::Play) text("スペース（またはタップ）で発射", 130, 220, GRAY);
  if (state == State::Clear) text("クリア！ Enter でもう一度", 120, 200, YELLOW, 22);
  if (state == State::Over) text("ゲームオーバー  Enter でもう一度", 100, 200, RED, 22);
}
