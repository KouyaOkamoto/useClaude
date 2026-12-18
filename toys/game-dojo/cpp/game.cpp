// game.cpp — game.h の中身。あなたのコード（main.cpp）と一緒にコンパイルされる。
//
// かく関数は、すぐには絵をかかずに「命令」を配列（cmds）にためる。
// 1 フレーム分たまったら、JavaScript 側（workers/cpp-game-worker.js）がまとめて読んで canvas にかく。
// 命令の形は README.md の「命令の形」を参照（C# 版と同じ）。
#include "game.h"

#include <cstring>

namespace {
enum Op { OP_CLEAR = 1, OP_RECT, OP_RECT_OUTLINE, OP_CIRCLE, OP_CIRCLE_OUTLINE, OP_LINE, OP_TEXT, OP_SOUND, OP_BEEP };

constexpr int MAX_CMDS = 1 << 16;   // 数値の個数
constexpr int MAX_TEXT = 1 << 16;   // 文字のバイト数
float cmds[MAX_CMDS];
int ncmds = 0;
char texts[MAX_TEXT];
int ntexts = 0;
int overflow = 0;  // あふれて捨てた命令の数

std::uint32_t keys_down = 0, keys_pressed = 0;
float mx = 0, my = 0;
int mouse_flags = 0;  // 1: 押している, 2: 押した瞬間
float elapsed = 0;
int frames = 0;
std::uint32_t rng = 2463534242u;

bool room(int n) {
  if (ncmds + n > MAX_CMDS) { overflow++; return false; }
  return true;
}
void put(float v) { cmds[ncmds++] = v; }
}  // namespace

void clear(Color c) {
  if (!room(2)) return;
  put(OP_CLEAR); put(float(c & 0xffffff));
}
void rect(float x, float y, float w, float h, Color c) {
  if (!room(6)) return;
  put(OP_RECT); put(x); put(y); put(w); put(h); put(float(c & 0xffffff));
}
void rect_outline(float x, float y, float w, float h, Color c, float width) {
  if (!room(7)) return;
  put(OP_RECT_OUTLINE); put(x); put(y); put(w); put(h); put(float(c & 0xffffff)); put(width);
}
void circle(float x, float y, float r, Color c) {
  if (!room(5)) return;
  put(OP_CIRCLE); put(x); put(y); put(r); put(float(c & 0xffffff));
}
void circle_outline(float x, float y, float r, Color c, float width) {
  if (!room(6)) return;
  put(OP_CIRCLE_OUTLINE); put(x); put(y); put(r); put(float(c & 0xffffff)); put(width);
}
void line(float x1, float y1, float x2, float y2, Color c, float width) {
  if (!room(7)) return;
  put(OP_LINE); put(x1); put(y1); put(x2); put(y2); put(float(c & 0xffffff)); put(width);
}
void text(const std::string& s, float x, float y, Color c, float size) {
  int len = int(s.size());
  if (ntexts + len > MAX_TEXT) { overflow++; return; }
  if (!room(7)) return;
  std::memcpy(texts + ntexts, s.data(), len);
  put(OP_TEXT); put(x); put(y); put(float(c & 0xffffff)); put(size); put(float(ntexts)); put(float(len));
  ntexts += len;
}

bool key_down(Key k) { return keys_down >> int(k) & 1; }
bool key_pressed(Key k) { return keys_pressed >> int(k) & 1; }
float mouse_x() { return mx; }
float mouse_y() { return my; }
bool mouse_down() { return mouse_flags & 1; }
bool mouse_pressed() { return mouse_flags & 2; }

void play_sound(Sound s) {
  if (!room(2)) return;
  put(OP_SOUND); put(float(int(s)));
}
void beep(float freq, float seconds) {
  if (!room(3)) return;
  put(OP_BEEP); put(freq); put(seconds);
}

// xorshift32（毎回同じ並びにならないよう、始めるときに JS から種をもらう）
static std::uint32_t next_random() {
  rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5;
  return rng;
}
float random_float(float lo, float hi) { return lo + (hi - lo) * float(next_random() >> 8) / float(1 << 24); }
int random_int(int lo, int hi) {
  if (hi < lo) return lo;
  return lo + int(next_random() % std::uint32_t(hi - lo + 1));
}
float time() { return elapsed; }
int frame_count() { return frames; }

// 書かなくてもよい関数（あなたが書けばそちらが使われる）
__attribute__((weak)) void setup() {}
__attribute__((weak)) void draw() {}

// ---- JavaScript から呼ぶ入口 ----
extern "C" {
__attribute__((export_name("gd_start"))) void gd_start(std::uint32_t seed) {
  rng = seed ? seed : 2463534242u;
  ncmds = ntexts = overflow = 0;
  setup();
}
// 1 フレーム進める。戻り値は命令（数値）の個数。setup でかいたものも最初のフレームに出す
__attribute__((export_name("gd_frame"))) int gd_frame(float dt, std::uint32_t down, std::uint32_t pressed,
                                                      float mouse_x_, float mouse_y_, int mflags) {
  keys_down = down;
  keys_pressed = pressed;
  mx = mouse_x_;
  my = mouse_y_;
  mouse_flags = mflags;
  update(dt);
  draw();
  elapsed += dt;
  frames++;
  return ncmds;
}
// gd_frame のあと、JS が読み終えたら呼ぶ
__attribute__((export_name("gd_reset"))) void gd_reset() { ncmds = ntexts = overflow = 0; }
__attribute__((export_name("gd_cmds"))) float* gd_cmds() { return cmds; }
__attribute__((export_name("gd_texts"))) char* gd_texts() { return texts; }
__attribute__((export_name("gd_overflow"))) int gd_overflow() { return overflow; }
}
