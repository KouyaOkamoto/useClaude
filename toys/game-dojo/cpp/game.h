// game.h — ゲーム道場（C++）で使える関数の一覧。
//
// あなたが書くのは次の 3 つの関数です（setup と draw は書かなくてもかまいません）。
//   void setup();          最初に 1 回だけ呼ばれる
//   void update(float dt); 毎フレーム呼ばれる（dt は前のフレームからの秒数。だいたい 1/60）
//   void draw();           毎フレーム update のあとに呼ばれる。ここで絵をかく
//
// 画面は横 WIDTH × 縦 HEIGHT。左上が (0, 0) で、右が x のプラス、下が y のプラス。
#pragma once
#include <cstdint>
#include <string>

constexpr int WIDTH = 480;
constexpr int HEIGHT = 360;

// ---- 色（0xRRGGBB） ----
using Color = std::uint32_t;
constexpr Color rgb(int r, int g, int b) {
  auto c = [](int v) { return std::uint32_t(v < 0 ? 0 : v > 255 ? 255 : v); };
  return (c(r) << 16) | (c(g) << 8) | c(b);
}
constexpr Color BLACK = 0x000000, WHITE = 0xffffff, GRAY = 0x808080, DARKGRAY = 0x404040,
                RED = 0xe53935, ORANGE = 0xfb8c00, YELLOW = 0xfdd835, GREEN = 0x43a047,
                SKYBLUE = 0x4fc3f7, BLUE = 0x1e88e5, PURPLE = 0x8e24aa, PINK = 0xf06292,
                BROWN = 0x795548, NAVY = 0x1a237e;

// ---- かく ----
void clear(Color color);                                          // 画面全体をぬりつぶす
void rect(float x, float y, float w, float h, Color color);       // 四角（左上が x, y）
void rect_outline(float x, float y, float w, float h, Color color, float width = 1);
void circle(float x, float y, float r, Color color);              // 円（中心が x, y）
void circle_outline(float x, float y, float r, Color color, float width = 1);
void line(float x1, float y1, float x2, float y2, Color color, float width = 1);
void text(const std::string& s, float x, float y, Color color, float size = 16);  // 文字（左上が x, y）

// ---- キーボード ----
enum class Key { Left, Right, Up, Down, Space, Enter, Z, X, C, A, S, D, W, Shift, Escape };
bool key_down(Key key);     // 押している間ずっと true
bool key_pressed(Key key);  // 押した瞬間のフレームだけ true

// ---- マウス（タッチ） ----
float mouse_x();
float mouse_y();
bool mouse_down();     // 押している間ずっと true
bool mouse_pressed();  // 押した瞬間のフレームだけ true

// ---- 音 ----
enum class Sound { Coin, Jump, Hit, Explode, Shoot, Select };
void play_sound(Sound s);             // 用意された効果音
void beep(float freq, float seconds); // freq Hz の音を seconds 秒

// ---- そのほか ----
float random_float(float lo, float hi);  // lo 以上 hi 未満の小数
int random_int(int lo, int hi);          // lo 以上 hi 以下の整数
float time();                            // ゲームが始まってからの秒数
int frame_count();                       // ゲームが始まってからのフレーム数

// あなたが書く関数
void setup();
void update(float dt);
void draw();
