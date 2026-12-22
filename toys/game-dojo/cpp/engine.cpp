// engine.cpp — エンジン本体: シーンの読み込み、毎フレームの処理、当たり判定、描画命令、再生中のインスペクター用の値。
// C# 版（csharp/src/Engine.cs）と同じ動きにする。シーンの形と命令の形は README.md を参照。
//
// 1 フレームの流れ: 入力 → start（まだのもの）→ UI のボタン（on_click）→ update → タイマー
//                  → 物理（Rigidbody を動かす・当たり判定・on_collision / on_trigger → 離れたものの on_collision_exit / on_trigger_exit → Kill Z）
//                  → カメラが追いかける（揺れも減らす）→ アニメ（Flipbook）を進める → destroy されたものを外す → （load_scene されていれば）シーンを切りかえる
//                  → 描画命令を作る（Debug::draw_line などはいちばん最後）
// destroy したオブジェクトのメモリは、再生を止めるまで解放しない（ポインタを持ち続けても壊れないように）
#include "engine.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <set>

struct EngineAccess;

namespace {
enum Op { OP_CLEAR = 1, OP_RECT, OP_ELLIPSE, OP_TEXT, OP_SOUND, OP_BEEP, OP_VIEW, OP_LIGHT, OP_MESH, OP_CAM2D, OP_IMAGE, OP_LINE, OP_LINE3, OP_STATS, OP_PLAY, OP_VOICE, OP_STOP };

struct ScriptInfo {
  Behaviour* (*make)();
  std::vector<gd::FieldInfo> fields;
};
std::map<std::string, ScriptInfo>& registry() {
  static std::map<std::string, ScriptInfo> r;
  return r;
}

// シーンの文字列から読んだ 1 オブジェクト分の設計図（シーンのオブジェクトとプレハブの両方）
struct ObjectDef {
  int id = 0;
  std::string name, tag;
  bool active = true;
  float x = 0, y = 0, rot = 0, sx = 1, sy = 1, z = 0, rx = 0, ry = 0, sz = 1;
  int anchor = 0, stretch = 0;  // AN 行
  int parent = 0;               // 親の id（0 なら親なし）
  std::vector<ObjectDef> kids;  // プレハブの子孫（プレハブのいちばん上だけが持つ）
  std::vector<std::string> shape, label, collider, rigidbody, mesh, light, camera, sprite, flipbook, tilemap, button, bar, audio;  // それぞれの行の値（先頭の記号を除く）
  bool player_start = false;    // PS 行
  std::vector<std::pair<std::string, std::vector<std::pair<std::string, std::string>>>> scripts;
};

// シーン 1 つ分（名前・背景色・最初にあるオブジェクト）
struct SceneDef {
  std::string name;
  Color background = BLACK;
  float gravity_scale = 1;  // 重力の倍率
  bool kill_z_on = false;   // Kill Z を使うか
  float kill_z = 0;
  std::vector<ObjectDef> objects;
  std::string player_prefab, mode_prefab;  // Game Mode（"" なら出さない）
};

// ---- 入力と時間 ----
std::uint32_t keys_down = 0, keys_pressed = 0;
Vector2 mouse;
int mouse_flags = 0;
Vector2 stick;
bool mouse_over_ui_ = false;
bool mouse_was_down = false;      // 前のフレームでマウスを押していたか（離した瞬間を知るため）
Button* pressed_button = nullptr;  // ボタンの上で押し始めたもの（離すまで）
bool ui_capture = false;           // ボタンの上で押し始めてから離すまで（ゲームにマウスを渡さない）
// 入力アクション（E 行）。keys / neg はキーのビット、stick は 0 なし / 1 左スティックの x / 2 y
struct ActionDef { std::string name; bool axis = false; std::uint32_t keys = 0, neg = 0; int stick = 0; float value = 0; bool held = false, was = false, pressed = false; };
std::vector<ActionDef> actions;
const char* const KEY_NAMES[] = {"Left", "Right", "Up", "Down", "Space", "Enter", "Z", "X", "C", "A", "S", "D", "W", "Shift", "Escape",
                                 "PadA", "PadB", "PadX", "PadY", "PadL", "PadR", "PadStart", "PadSelect", "PadUp", "PadDown", "PadLeft", "PadRight"};
float delta = 0, elapsed_time = 0;
int frames = 0;
RandomStream rng{1};

// ---- シーン ----
Color background = BLACK;
bool is_3d = false;  // D 行が 3 なら 3D のプロジェクト
std::vector<SceneDef> scenes;
int current = -1;        // いまのシーン（scenes の番号）
int pending_scene = -1;  // load_scene で次に読むシーン（フレームの終わりに切りかえる）
// Game Mode（シーンの設定の「プレイヤー」と「ルール」のプレハブ）
GameObject* player_ = nullptr;
GameObject* mode_ = nullptr;
std::string player_from, mode_from;  // player_・mode_ を作ったプレハブの名前
std::string start_name_, pending_start_name;
std::map<std::string, ObjectDef> prefabs;
std::map<int, std::string> prefab_of;  // プレハブの中の id → そのプレハブの名前
// セーブ（Save::set_int など）。再生を止めても残すため、変わったら JS に渡す
std::map<std::string, std::string> save_data;
bool save_dirty = false;
// セーブのスロット: スロット 0 のキーはそのまま（"@" で始まるものだけ "@0:"）、ほかは "@番号:キー" で save_data に入れる
constexpr int MAX_SLOT = 99;
int save_slot = 0;
// Stat 表示
bool show_stats_ = false;
double script_ms = 0, physics_ms = 0;
double now_ms() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
std::vector<GameObject*> objects, added;
std::vector<std::unique_ptr<GameObject>> owned;  // 作ったものすべて（止めるまで解放しない）
std::vector<Behaviour*> pending_start;
// いま触れている組（前のフレームと、このフレーム）。並びは見つけた順（離れたときに呼ぶ順を C# 版とそろえる）
struct Contact { long long key; GameObject* a; GameObject* b; bool trigger; };
std::vector<Contact> contacts, next_contacts;
std::set<long long> contact_keys, next_keys;
// シーンの設定（N 行）。スクリプトから Physics::set_gravity_scale などで変えられる
float gravity_scale_ = 1, kill_z_ = 0;
bool kill_z_on_ = false;
int next_id = 100000;
std::string error;

// ---- コリジョンのレイヤー（X 行）と、レイヤーの組ごとの応答（Y 行。0 ぶつかる / 1 重なるだけ / 2 無視） ----
constexpr int MAX_LAYERS = 32;
std::vector<std::string> layer_names{"Default"};
unsigned char response_table[MAX_LAYERS * MAX_LAYERS];

// ---- インポートした画像（Q 行の順。IMAGE 命令ではこの番号でさす） ----
struct ImageInfo { std::string name; int w, h; };
std::vector<ImageInfo> images;
// アニメ（K 行）: 名前・画像・1 秒のコマ数・くり返すか・コマ（画像の中の範囲）
struct AnimDef { std::string name, image; float fps = 8; bool loop = true; std::vector<Rect> frames; };
std::vector<AnimDef> anims;

// ---- タイマー（Behaviour::set_timer） ----
struct TimerEntry {
  int id;
  Behaviour* owner;
  float remain, interval;
  bool loop, dead;
  std::function<void()> fn;
};
std::vector<TimerEntry> timers;
int next_timer = 1;

// ---- Tween ----
enum class TweenKind { Move, Rotate, Scale, Color, Value };
struct TweenEntry {
  int id = 0;
  GameObject* target = nullptr;  // move など。destroy されたら止まる
  Behaviour* owner = nullptr;    // 作ったスクリプト（エラーの説明・value の止まる条件）
  TweenKind kind = TweenKind::Move;
  Vector3 from, to;  // rotate は z、value は x
  Color from_color, to_color;
  float duration = 0, elapsed = 0, delay_left = 0;
  Ease ease = Ease::OutQuad;
  int loops = 1, played = 0;  // loops: 全部で何回（-1 でずっと）
  bool yoyo = false, started = false, fresh = true, dead = false;
  std::function<void(float)> set;
  std::function<void()> done;
};
std::vector<TweenEntry> tweens;
int next_tween = 1;
Behaviour* running = nullptr;  // いま呼んでいるスクリプト

// ---- 音（SND 行の音・鳴っている音） ----
struct ClipInfo { std::string name; float dur; };
std::vector<ClipInfo> clips;
struct VoiceEntry {
  int id = 0, clip = 0;
  float scale = 1, pitch = 1;  // scale: play で渡した音量（AudioSource のものは、さらに source->volume をかける）
  bool loop = false, music = false;
  double end = 0;               // 鳴り終わる時刻（elapsed_time。くり返しはずっと）
  AudioSource* source = nullptr;  // AudioSource が鳴らしたもの（消えたら止める・距離で小さくする）
  bool main = false;            // source->play() のもの（source->pitch についていく）
  bool has_at = false;          // Audio::play_at の位置
  Vector3 at;
  float sent_volume = -1, sent_pan = 0, sent_pitch = 1;
};
std::vector<VoiceEntry> voices;
int next_voice = 1;
const int MAX_VOICES = 32;
int music_voice = 0;  // BGM の voice の番号（0 ならなし）
float music_volume_ = 1;

// ---- カメラの切りかえ（Camera::switch_to） ----
struct Pose {
  Vector3 pos, rot;
  float fov;
  float ortho = 0;  // 正投影なら、画面の上半分に入る長さ（0 なら透視）
};
Camera* view_override = nullptr;
bool blending = false;
Pose blend_from{};
float blend_time = 0, blend_elapsed = 0;
float shake_strength = 0, shake_time = 0, shake_left = 0;  // Camera::shake

// ---- デバッグ描画（Debug::draw_line など）。kind 0 線 / 1 箱 / 2 文字 ----
struct DebugDraw { int kind; Vector3 a, b; std::string text; std::uint32_t color; float left; };
std::vector<DebugDraw> debug_draws;
constexpr size_t MAX_DEBUG_DRAWS = 4096;
std::string where_now;  // いま呼んでいるスクリプトの関数（トラップしたときの説明に使う）

// ---- 描画命令 ----
constexpr int MAX_CMDS = 1 << 17, MAX_TEXT = 1 << 16;
float cmds[MAX_CMDS];
int ncmds = 0, overflow = 0;
char texts[MAX_TEXT];
int ntexts = 0;

// JS とのやりとりに使う文字列
std::string input_buf, output_buf;

void reset_buffer() { ncmds = ntexts = overflow = 0; }

void put(std::initializer_list<float> v) {
  if (ncmds + int(v.size()) > MAX_CMDS) { overflow++; return; }
  for (float f : v) cmds[ncmds++] = f;
}
void put_text(const std::string& s, float x, float y, float size, Color color, int align) {
  int len = int(s.size());
  if (ntexts + len > MAX_TEXT || ncmds + 8 > MAX_CMDS) { overflow++; return; }
  std::memcpy(texts + ntexts, s.data(), len);
  put({OP_TEXT, x, y, size, float(color.rgb), float(align), float(ntexts), float(len)});
  ntexts += len;
}

// ---- 文字列の形 ----
std::vector<std::string> split(const std::string& s, char sep) {
  std::vector<std::string> out;
  std::string cur;
  for (char c : s) {
    if (c == sep) { out.push_back(cur); cur.clear(); }
    else cur += c;
  }
  out.push_back(cur);
  return out;
}
// "Space,Z,PadA" → キーのビット（知らない名前は飛ばす）
std::uint32_t key_bits(const std::string& list) {
  std::uint32_t bits = 0;
  for (const auto& n : split(list, ','))
    for (int i = 0; i < int(sizeof KEY_NAMES / sizeof KEY_NAMES[0]); i++)
      if (n == KEY_NAMES[i]) bits |= 1u << i;
  return bits;
}
std::string escape(const std::string& s) {
  std::string o;
  for (char c : s) {
    if (c == '\\') o += "\\\\";
    else if (c == '\t') o += "\\t";
    else if (c == '\n') o += "\\n";
    else o += c;
  }
  return o;
}
std::string unescape(const std::string& s) {
  std::string o;
  for (size_t i = 0; i < s.size(); i++) {
    if (s[i] != '\\' || i + 1 >= s.size()) { o += s[i]; continue; }
    char c = s[++i];
    o += c == 't' ? '\t' : c == 'n' ? '\n' : c;
  }
  return o;
}
float to_f(const std::string& s) {
  char* end = nullptr;
  float v = std::strtof(s.c_str(), &end);
  return std::isfinite(v) ? v : 0;
}
int to_i(const std::string& s) { return int(std::strtod(s.c_str(), nullptr)); }
// float を、読み戻すと同じ値になるいちばん短い形で（C# の "R" と同じ考え方。0.9f は 0.9）
std::string fmt(float v) {
  char b[32];
  for (int precision = 6; precision <= 9; precision++) {
    std::snprintf(b, sizeof b, "%.*g", precision, double(v));
    if (std::strtof(b, nullptr) == v) break;
  }
  return b;
}
const std::string& at(const std::vector<std::string>& v, size_t i) {
  static const std::string empty;
  return i < v.size() ? v[i] : empty;
}
}  // namespace

// エンジンからだけ触る private なもの
struct EngineAccess {
  static void button_state(Button& b, bool hovered, bool pressed, bool clicked) { b.hovered_ = hovered; b.pressed_ = pressed; b.clicked_ = clicked; }
  static std::string& image(Sprite& s) { return s.image_; }
  static std::string& clip(AudioSource& a) { return a.clip_; }
  static int& voice(AudioSource& a) { return a.voice_; }
  static bool& was_active(AudioSource& a) { return a.was_active_; }
  static void set_id(GameObject& o, int id) { o.id_ = id; }
  static void add(GameObject& o, Component* c) {
    c->owner_ = &o;
    o.components_.emplace_back(c);
  }
  static std::vector<std::unique_ptr<Component>>& components(GameObject& o) { return o.components_; }
  static void set_transform(GameObject& o, Transform* t) { o.transform_ = t; }
  static void destroy(GameObject& o) { o.destroyed_ = true; }
  static bool& from_prefab(GameObject& o) { return o.from_prefab_; }
  static bool& persistent(GameObject& o) { return o.persistent_; }
  static void set_grounded(Rigidbody& r, bool g) { r.grounded_ = g; }
  static float& rx(Transform& t) { return t.rx_; }
  static float& ry(Transform& t) { return t.ry_; }
  static Transform*& parent(Transform& t) { return t.parent_; }
  static std::vector<Transform*>& children(Transform& t) { return t.children_; }
  static void world(const Transform& t, Vector3& p, Vector3& e, Vector3& k) { t.world(p, e, k); }
  static std::string& script_name(Behaviour& b) { return b.script_name_; }
  static int& layer(Collider& c) { return c.layer_; }
  static GameObject*& target(Camera& c) { return c.target_; }
  static std::string& follow_name(Camera& c) { return c.follow_name_; }
  static bool& snapped(Camera& c) { return c.snapped_; }
  static std::string& current(Flipbook& f) { return f.current_; }
  static float& time(Flipbook& f) { return f.time_; }
  static int& frame(Flipbook& f) { return f.frame_; }
  static bool& playing(Flipbook& f) { return f.playing_; }
  static std::string& image(Tilemap& m) { return m.image_; }
  static int& cols(Tilemap& m) { return m.cols_; }
  static int& rows(Tilemap& m) { return m.rows_; }
  static int& layer(Tilemap& m) { return m.layer_; }
  static std::vector<int>& tiles(Tilemap& m) { return m.tiles_; }
};
namespace {
const AnimDef* find_anim(const std::string& name) {
  for (auto& a : anims)
    if (a.name == name) return &a;
  return nullptr;
}
// いまのコマを Sprite に写す（画像と region）
void apply_frame(Flipbook& fb, const AnimDef& a) {
  if (a.frames.empty()) return;
  int& f = EngineAccess::frame(fb);
  f = std::clamp(f, 0, int(a.frames.size()) - 1);
  if (auto* sp = fb.get_component<Sprite>()) {
    EngineAccess::image(*sp) = a.image;
    sp->region = a.frames[f];
  }
}
}  // namespace

// ---- タイルマップ ----
namespace {
constexpr int MAX_TILE_SIDE = 1000, MAX_TILES = 250000;

void resize_tiles(Tilemap& m, int cols, int rows) {
  cols = std::clamp(cols, 0, MAX_TILE_SIDE);
  rows = std::clamp(rows, 0, MAX_TILE_SIDE);
  if ((long long)cols * rows > MAX_TILES) rows = MAX_TILES / std::max(cols, 1);
  EngineAccess::cols(m) = cols;
  EngineAccess::rows(m) = rows;
  EngineAccess::tiles(m).assign(size_t(cols) * rows, -1);
}

// タイルの並び: "," で区切り、1 つは「番号」か「番号*いくつ」。空きは "."（例: .*40,1*10,2）
void parse_tiles(std::vector<int>& tiles, const std::string& s) {
  size_t i = 0, pos = 0;
  while (pos <= s.size()) {
    size_t end = s.find(',', pos);
    if (end == std::string::npos) end = s.size();
    std::string tok = s.substr(pos, end - pos);
    pos = end + 1;
    if (tok.empty()) continue;
    size_t star = tok.find('*');
    std::string head = star == std::string::npos ? tok : tok.substr(0, star);
    int v = head == "." ? -1 : std::max(to_i(head), -1);
    int k = star == std::string::npos ? 1 : to_i(tok.substr(star + 1));
    for (; k > 0 && i < tiles.size(); k--) tiles[i++] = v;
  }
}

std::string format_tiles(const std::vector<int>& tiles) {
  std::string out;
  for (size_t i = 0; i < tiles.size();) {
    size_t j = i;
    while (j < tiles.size() && tiles[j] == tiles[i]) j++;
    if (!out.empty()) out += ',';
    out += tiles[i] < 0 ? std::string(".") : std::to_string(tiles[i]);
    if (j - i > 1) out += "*" + std::to_string(j - i);
    i = j;
  }
  return out;
}

// マップの左上（ワールド）と 1 マスの大きさ
struct CellBox { float l, t, w, h; };
CellBox cells(const Tilemap& m) {
  Vector3 p, e, k;
  EngineAccess::world(m.transform(), p, e, k);
  float cw = std::fabs(m.tile_size.x * k.x), ch = std::fabs(m.tile_size.y * k.y);
  return {p.x - cw * m.columns() / 2, p.y - ch * m.rows() / 2, cw, ch};
}
}  // namespace

namespace {
GameObject* make_object(int id) {
  owned.push_back(std::make_unique<GameObject>());
  GameObject* o = owned.back().get();
  EngineAccess::set_id(*o, id);
  auto* t = new Transform();
  EngineAccess::add(*o, t);
  EngineAccess::set_transform(*o, t);
  return o;
}
}  // namespace

// ================= 値の文字列 =================

std::string Vector2::to_string() const {
  char b[64];
  std::snprintf(b, sizeof b, "(%.2f, %.2f)", double(x), double(y));
  return b;
}
std::string Vector3::to_string() const {
  char b[96];
  std::snprintf(b, sizeof b, "(%.2f, %.2f, %.2f)", double(x), double(y), double(z));
  return b;
}

namespace gd {
std::string format_value(float v) { return fmt(v); }
std::string format_value(int v) { return std::to_string(v); }
std::string format_value(bool v) { return v ? "1" : "0"; }
std::string format_value(const std::string& v) { return escape(v); }
std::string format_value(Color v) { return std::to_string(v.rgb); }
std::string format_value(Vector2 v) { return fmt(v.x) + "," + fmt(v.y); }
std::string format_value(Vector3 v) { return fmt(v.x) + "," + fmt(v.y) + "," + fmt(v.z); }
void parse_value(const std::string& s, float& v) { v = to_f(s); }
void parse_value(const std::string& s, int& v) { v = to_i(s); }
void parse_value(const std::string& s, bool& v) { v = s == "1" || s == "true"; }
void parse_value(const std::string& s, std::string& v) { v = unescape(s); }
void parse_value(const std::string& s, Color& v) { v = Color(std::uint32_t(to_i(s))); }
void parse_value(const std::string& s, Vector2& v) {
  auto p = split(s, ',');
  v = {to_f(at(p, 0)), to_f(at(p, 1))};
}
void parse_value(const std::string& s, Vector3& v) {
  auto p = split(s, ',');
  v = {to_f(at(p, 0)), to_f(at(p, 1)), to_f(at(p, 2))};
}
Registrar::Registrar(const char* name, Behaviour* (*make)(), std::vector<FieldInfo> fields) {
  registry()[name] = ScriptInfo{make, std::move(fields)};
}
}  // namespace gd

// ================= 読み込み =================

namespace {
bool i_has(const std::vector<std::string>& v, size_t i) { return i < v.size() && !v[i].empty(); }

GameObject* create(const ObjectDef& d, int id) {
  GameObject* go = make_object(id);
  go->name = d.name;
  go->tag = d.tag;
  go->active = d.active;
  go->transform().position = {d.x, d.y, d.z};
  go->transform().set_euler_angles({d.rx, d.ry, d.rot});
  go->transform().scale = {d.sx, d.sy, d.sz};
  go->transform().anchor = Anchor(d.anchor);
  go->transform().stretch = Stretch(d.stretch);
  if (!d.shape.empty()) {
    auto* s = new Shape();
    s->kind = ShapeKind(to_i(at(d.shape, 0)));
    s->size = {to_f(at(d.shape, 1)), to_f(at(d.shape, 2))};
    s->color = Color(std::uint32_t(to_i(at(d.shape, 3))));
    s->order = to_i(at(d.shape, 4));
    s->screen = at(d.shape, 5) == "1";
    EngineAccess::add(*go, s);
  }
  if (!d.sprite.empty()) {
    auto* s = new Sprite();
    auto num = [&](size_t i) { return i < d.sprite.size() ? d.sprite[i] : std::string("0"); };
    EngineAccess::image(*s) = unescape(d.sprite[0]);  // ない画像は、かかないだけ
    s->size = {to_f(num(1)), to_f(num(2))};
    s->color = Color(std::uint32_t(to_i(num(3))));
    s->order = to_i(num(4));
    s->flip_x = num(5) == "1";
    s->flip_y = num(6) == "1";
    s->region = {to_f(num(7)), to_f(num(8)), to_f(num(9)), to_f(num(10))};
    s->screen = num(11) == "1";
    EngineAccess::add(*go, s);
  }
  if (!d.button.empty()) {
    auto* b = new Button();
    auto num = [&](size_t i) { return i < d.button.size() ? d.button[i] : std::string(); };
    b->interactable = num(0) != "0";
    if (!num(1).empty()) b->normal_color = Color(std::uint32_t(to_i(num(1))));
    if (!num(2).empty()) b->hover_color = Color(std::uint32_t(to_i(num(2))));
    if (!num(3).empty()) b->pressed_color = Color(std::uint32_t(to_i(num(3))));
    if (!num(4).empty()) b->disabled_color = Color(std::uint32_t(to_i(num(4))));
    EngineAccess::add(*go, b);
  }
  if (!d.audio.empty()) {
    auto* a = new AudioSource();
    auto num = [&](size_t i, float def) { return i < d.audio.size() && !d.audio[i].empty() ? to_f(d.audio[i]) : def; };
    a->volume = num(1, 1); a->pitch = num(2, 1);
    a->loop = at(d.audio, 3) == "1"; a->play_on_start = at(d.audio, 4) == "1"; a->spatial = at(d.audio, 5) == "1";
    a->min_distance = num(6, is_3d ? 2 : 100); a->max_distance = num(7, is_3d ? 30 : 600);
    EngineAccess::clip(*a) = unescape(at(d.audio, 0));
    EngineAccess::add(*go, a);
  }
  if (!d.bar.empty()) {
    auto* b = new Bar();
    auto num = [&](size_t i, const char* def) { return i < d.bar.size() && !d.bar[i].empty() ? d.bar[i] : std::string(def); };
    b->value = std::clamp(to_f(num(0, "1")), 0.0f, 1.0f);
    b->size = {to_f(num(1, "120")), to_f(num(2, "12"))};
    if (i_has(d.bar, 3)) b->fill_color = Color(std::uint32_t(to_i(d.bar[3])));
    if (i_has(d.bar, 4)) b->back_color = Color(std::uint32_t(to_i(d.bar[4])));
    b->direction = BarDirection(std::clamp(to_i(num(5, "0")), 0, 3));
    b->order = to_i(num(6, "100"));
    b->screen = num(7, "1") != "0";
    EngineAccess::add(*go, b);
  }
  if (!d.label.empty()) {
    auto* l = new Label();
    l->size = to_f(at(d.label, 0));
    l->color = Color(std::uint32_t(to_i(at(d.label, 1))));
    l->order = to_i(at(d.label, 2));
    l->align = TextAlign(to_i(at(d.label, 3)));
    l->text = unescape(at(d.label, 4));
    l->screen = at(d.label, 5) == "1";
    EngineAccess::add(*go, l);
  }
  if (!d.flipbook.empty()) {
    auto* fb = new Flipbook();
    fb->speed = d.flipbook.size() > 1 ? to_f(d.flipbook[1]) : 1;
    fb->auto_play = d.flipbook.size() <= 2 || d.flipbook[2] == "1";
    EngineAccess::current(*fb) = unescape(d.flipbook[0]);
    EngineAccess::add(*go, fb);
    if (const AnimDef* an = find_anim(fb->current())) {
      EngineAccess::playing(*fb) = fb->auto_play;
      apply_frame(*fb, *an);  // 止まっていても最初のコマを見せる
    }
  }
  if (!d.tilemap.empty()) {
    auto* m = new Tilemap();
    auto num = [&](size_t i) { return i < d.tilemap.size() ? d.tilemap[i] : std::string("0"); };
    EngineAccess::image(*m) = unescape(d.tilemap[0]);
    m->tile_size = {to_f(num(1)), to_f(num(2))};
    m->order = to_i(num(5));
    m->solid = num(6) == "1";
    EngineAccess::layer(*m) = std::clamp(to_i(num(7)), 0, int(layer_names.size()) - 1);
    resize_tiles(*m, to_i(num(3)), to_i(num(4)));
    if (d.tilemap.size() > 8) parse_tiles(EngineAccess::tiles(*m), d.tilemap[8]);
    EngineAccess::add(*go, m);
  }
  if (!d.collider.empty()) {
    auto* c = new Collider();
    c->kind = ColliderKind(to_i(at(d.collider, 0)));
    c->size = {to_f(at(d.collider, 1)), to_f(at(d.collider, 2)), d.collider.size() > 4 ? to_f(at(d.collider, 4)) : 32.0f};
    c->is_trigger = at(d.collider, 3) == "1";
    EngineAccess::layer(*c) = std::clamp(to_i(at(d.collider, 5)), 0, int(layer_names.size()) - 1);
    c->friction = to_f(at(d.collider, 6));
    EngineAccess::add(*go, c);
  }
  if (!d.rigidbody.empty()) {
    auto* r = new Rigidbody();
    r->velocity = {to_f(at(d.rigidbody, 0)), to_f(at(d.rigidbody, 1)), to_f(at(d.rigidbody, 4))};
    r->gravity = to_f(at(d.rigidbody, 2));
    r->bounciness = to_f(at(d.rigidbody, 3));
    r->drag = to_f(at(d.rigidbody, 5));
    EngineAccess::add(*go, r);
  }
  if (!d.mesh.empty()) {
    auto* m = new Mesh();
    m->kind = MeshKind(to_i(at(d.mesh, 0)));
    m->color = Color(std::uint32_t(to_i(at(d.mesh, 1))));
    EngineAccess::add(*go, m);
  }
  if (!d.light.empty()) {
    auto* l = new Light();
    l->color = Color(std::uint32_t(to_i(at(d.light, 0))));
    l->intensity = to_f(at(d.light, 1));
    EngineAccess::add(*go, l);
  }
  if (!d.camera.empty()) {
    auto* c = new Camera();
    c->fov = to_f(at(d.camera, 0));
    c->near = to_f(at(d.camera, 1));
    c->far = to_f(at(d.camera, 2));
    if (d.camera.size() > 3) {
      c->offset = {to_f(at(d.camera, 4)), to_f(at(d.camera, 5)), to_f(at(d.camera, 6))};
      c->lag = to_f(at(d.camera, 7));
      c->look_at_target = at(d.camera, 8) != "0";
      c->limit_bounds = at(d.camera, 9) == "1";
      c->bounds_min = {to_f(at(d.camera, 10)), to_f(at(d.camera, 11))};
      c->bounds_max = {to_f(at(d.camera, 12)), to_f(at(d.camera, 13))};
      c->orthographic = at(d.camera, 14) == "1";
      if (!at(d.camera, 15).empty()) c->ortho_width = to_f(at(d.camera, 15));
      EngineAccess::follow_name(*c) = unescape(at(d.camera, 3));
    }
    EngineAccess::add(*go, c);
  }
  if (d.player_start) EngineAccess::add(*go, new PlayerStart());
  for (auto& [script, fields] : d.scripts) {
    auto it = registry().find(script);
    if (it == registry().end()) {
      error = "「" + d.name + "」に付いているスクリプト " + script +
              " が見つかりません（クラス名とスクリプト名を同じにして、REGISTER_SCRIPT を書きます）";
      return nullptr;
    }
    where_now = script + " のコンストラクタ（" + d.name + "）";
    Behaviour* b = it->second.make();
    EngineAccess::script_name(*b) = script;
    for (auto& [name, value] : fields)
      for (auto& f : it->second.fields)
        if (name == f.name) f.set(b, value);  // 消えたフィールドは無視する
    EngineAccess::add(*go, b);
    pending_start.push_back(b);
  }
  return go;
}

// t が root か、その子孫か
bool is_inside(Transform* t, Transform* root) {
  for (Transform* x = t; x; x = x->parent()) if (x == root) return true;
  return false;
}

// シーンやプレハブの設計図の親子（parent は設計図の id）を、作ったオブジェクトにつなぐ
void link(const std::vector<std::pair<const ObjectDef*, GameObject*>>& made) {
  std::map<int, GameObject*> by_id;
  for (auto& [d, go] : made) by_id.emplace(d->id, go);
  for (auto& [d, go] : made) {
    auto it = by_id.find(d->parent);
    if (d->parent == 0 || d->parent == d->id || it == by_id.end()) continue;
    Transform* p = &it->second->transform();
    if (is_inside(p, &go->transform())) continue;  // 輪になっている設計図は、つながない
    EngineAccess::parent(go->transform()) = p;
    EngineAccess::children(*p).push_back(&go->transform());
  }
}

// destroy したものを一覧から外す（親の子の一覧からも）
void prune() {
  for (auto* list : {&objects, &added})
    for (auto* o : *list) {
      Transform* p = o->transform().parent();
      if (!o->is_destroyed() || !p) continue;
      auto& ch = EngineAccess::children(*p);
      ch.erase(std::remove(ch.begin(), ch.end(), &o->transform()), ch.end());
      EngineAccess::parent(o->transform()) = nullptr;
    }
  auto gone = [](GameObject* o) { return o->is_destroyed(); };
  objects.erase(std::remove_if(objects.begin(), objects.end(), gone), objects.end());
  added.erase(std::remove_if(added.begin(), added.end(), gone), added.end());
}

void enter_game_mode();

// シーンに入る: dont_destroy_on_load していないオブジェクトを全部消して、そのシーンのオブジェクトを作る
bool enter(int index) {
  for (auto* list : {&objects, &added})
    for (auto* o : *list)
      if (!EngineAccess::persistent(o->transform().root().game_object())) EngineAccess::destroy(*o);
  prune();
  pending_start.erase(std::remove_if(pending_start.begin(), pending_start.end(),
                                     [](Behaviour* b) { return b->game_object().is_destroyed(); }),
                      pending_start.end());
  contacts.clear(); contact_keys.clear();
  debug_draws.clear(); shake_left = 0;
  blending = false;
  current = index;
  background = scenes[index].background;
  gravity_scale_ = scenes[index].gravity_scale; kill_z_on_ = scenes[index].kill_z_on; kill_z_ = scenes[index].kill_z;
  std::set<int> used;
  for (auto* list : {&objects, &added})
    for (auto* o : *list) used.insert(o->id());
  std::vector<std::pair<const ObjectDef*, GameObject*>> made;
  for (auto& d : scenes[index].objects) {
    // 残したオブジェクトと番号がかさなるとき（同じシーンを読み直したときなど）は、新しい番号にする
    GameObject* go = create(d, used.count(d.id) ? next_id++ : d.id);
    if (!go) return false;
    objects.push_back(go);
    made.push_back({&d, go});
  }
  link(made);
  start_name_ = std::move(pending_start_name);
  pending_start_name.clear();
  enter_game_mode();
  return true;
}

int scene_index(const std::string& name) {
  for (size_t i = 0; i < scenes.size(); i++)
    if (scenes[i].name == name) return int(i);
  return -1;
}

std::string load(const std::string& text, std::uint32_t seed) {
  objects.clear(); added.clear(); pending_start.clear(); prefabs.clear(); prefab_of.clear(); owned.clear();
  scenes.clear(); current = pending_scene = -1;
  player_ = mode_ = nullptr; player_from.clear(); mode_from.clear(); start_name_.clear(); pending_start_name.clear();
  save_data.clear(); save_dirty = false; save_slot = 0;
  Screen::WIDTH = 480; Screen::HEIGHT = 360; show_stats_ = false; script_ms = physics_ms = 0;
  contacts.clear(); next_contacts.clear(); contact_keys.clear(); next_keys.clear();
  debug_draws.clear(); shake_left = 0;
  gravity_scale_ = 1; kill_z_on_ = false; kill_z_ = 0;
  next_id = 100000; frames = 0; elapsed_time = 0; delta = 0;
  layer_names.assign(1, "Default");
  std::memset(response_table, 0, sizeof response_table);
  images.clear();
  anims.clear();
  timers.clear(); next_timer = 1;
  tweens.clear(); next_tween = 1; running = nullptr;
  clips.clear(); voices.clear(); next_voice = 1; music_voice = 0; music_volume_ = 1;
  view_override = nullptr; blending = false;
  keys_down = keys_pressed = 0; mouse_flags = 0; stick = {};
  mouse_over_ui_ = mouse_was_down = ui_capture = false; pressed_button = nullptr;
  actions.clear();
  rng.reset(int(seed));
  background = BLACK;
  is_3d = false;
  error.clear();
  reset_buffer();

  std::string start;
  ObjectDef* cur = nullptr;
  auto scene0 = [&]() -> SceneDef& {  // N 行より前に O 行があったとき（古い形）
    if (scenes.empty()) scenes.push_back({"Main", background, {}});
    return scenes.back();
  };
  for (auto& raw : split(text, '\n')) {
    if (raw.empty()) continue;
    auto p = split(raw, '\t');
    const std::string& k = p[0];
    std::vector<std::string> rest(p.begin() + 1, p.end());
    if (k == "G") {
      background = Color(std::uint32_t(to_i(at(p, 1))));
      if (!scenes.empty()) scenes.back().background = background;
    } else if (k == "D") is_3d = to_i(at(p, 1)) == 3;
    else if (k == "SCREEN") {
      Screen::WIDTH = std::clamp(to_i(at(p, 1)), 64, 1920);
      Screen::HEIGHT = std::clamp(p.size() > 2 ? to_i(p[2]) : 360, 64, 1920);
    }
    else if (k == "M") start = unescape(at(p, 1));
    else if (k == "N") {
      SceneDef sd;
      sd.name = unescape(at(p, 1));
      sd.background = Color(std::uint32_t(to_i(at(p, 2))));
      sd.gravity_scale = at(p, 3).empty() ? 1 : to_f(at(p, 3));
      sd.kill_z_on = at(p, 4) == "1";
      sd.kill_z = to_f(at(p, 5));
      sd.player_prefab = unescape(at(p, 6));
      sd.mode_prefab = unescape(at(p, 7));
      scenes.push_back(std::move(sd));
      cur = nullptr;
    }
    else if (k == "SND") clips.push_back({unescape(at(p, 1)), p.size() > 2 ? std::max(to_f(at(p, 2)), 0.0f) : 0.0f});
    else if (k == "Q") images.push_back({unescape(at(p, 1)), to_i(at(p, 2)), to_i(at(p, 3))});
    else if (k == "K") {
      AnimDef a;
      a.name = unescape(at(p, 1));
      a.image = unescape(at(p, 2));
      a.fps = p.size() > 3 ? to_f(p[3]) : 8;
      a.loop = p.size() <= 4 || p[4] == "1";
      for (size_t i = 5; i + 3 < p.size(); i += 4) a.frames.push_back({to_f(p[i]), to_f(p[i + 1]), to_f(p[i + 2]), to_f(p[i + 3])});
      anims.push_back(a);
    }
    else if (k == "E") {
      ActionDef a;
      a.name = unescape(at(p, 1));
      a.axis = at(p, 2) == "1";
      a.keys = key_bits(at(p, 3));
      a.neg = key_bits(at(p, 4));
      a.stick = to_i(at(p, 5));
      actions.push_back(a);
    }
    else if (k == "V") save_data[unescape(at(p, 1))] = unescape(at(p, 2));
    else if (k == "X") {
      layer_names.clear();
      for (size_t i = 1; i < p.size() && int(layer_names.size()) < MAX_LAYERS; i++) layer_names.push_back(unescape(p[i]));
      if (layer_names.empty()) layer_names.push_back("Default");
    } else if (k == "Y") {
      int a = to_i(at(p, 1)), b = to_i(at(p, 2));
      if (a >= 0 && b >= 0 && a < MAX_LAYERS && b < MAX_LAYERS)
        response_table[a * MAX_LAYERS + b] = response_table[b * MAX_LAYERS + a] = (unsigned char)std::clamp(to_i(at(p, 3)), 0, 2);
    }
    else if (k == "O" || k == "P") {
      ObjectDef d;
      d.id = to_i(at(p, 1)); d.name = unescape(at(p, 2)); d.tag = unescape(at(p, 3)); d.active = at(p, 4) == "1";
      d.x = to_f(at(p, 5)); d.y = to_f(at(p, 6)); d.rot = to_f(at(p, 7)); d.sx = to_f(at(p, 8)); d.sy = to_f(at(p, 9));
      if (p.size() > 13) { d.z = to_f(at(p, 10)); d.rx = to_f(at(p, 11)); d.ry = to_f(at(p, 12)); d.sz = to_f(at(p, 13)); }
      if (p.size() > 14) d.parent = to_i(at(p, 14));
      auto root = prefab_of.find(d.parent);
      if (k == "O") { auto& sc = scene0(); sc.objects.push_back(d); cur = &sc.objects.back(); }
      else if (d.parent != 0 && root != prefab_of.end()) {  // プレハブの子
        auto& kids = prefabs[root->second].kids;
        prefab_of[d.id] = root->second;
        kids.push_back(d);
        cur = &kids.back();
      } else {
        d.parent = 0;
        prefab_of[d.id] = d.name;
        prefabs[d.name] = d;
        cur = &prefabs[d.name];
      }
    } else if (!cur) continue;
    else if (k == "AN") { cur->anchor = std::clamp(to_i(at(p, 1)), 0, 8); cur->stretch = std::clamp(to_i(at(p, 2)), 0, 3); }
    else if (k == "S") cur->shape = rest;
    else if (k == "L") cur->label = rest;
    else if (k == "BN") cur->button = rest;
    else if (k == "BR") cur->bar = rest;
    else if (k == "AU") cur->audio = rest;
    else if (k == "PS") { if (cur) cur->player_start = true; }
    else if (k == "I") cur->sprite = rest;
    else if (k == "J") cur->flipbook = rest;
    else if (k == "U") cur->tilemap = rest;
    else if (k == "C") cur->collider = rest;
    else if (k == "R") cur->rigidbody = rest;
    else if (k == "W") cur->mesh = rest;
    else if (k == "T") cur->light = rest;
    else if (k == "A") cur->camera = rest;
    else if (k == "B") cur->scripts.push_back({at(p, 1), {}});
    else if (k == "F" && !cur->scripts.empty()) cur->scripts.back().second.push_back({at(p, 1), at(p, 2)});
  }
  if (scenes.empty()) scenes.push_back({"Main", background, {}});
  int first = scene_index(start);
  if (!enter(first < 0 ? 0 : first)) return error;
  where_now.clear();
  return "";
}

std::vector<GameObject*> alive() {
  std::vector<GameObject*> v;
  for (auto* o : objects) if (!o->is_destroyed()) v.push_back(o);
  for (auto* o : added) if (!o->is_destroyed()) v.push_back(o);
  return v;
}

void fail(const std::string& message) {
  std::fprintf(stderr, "%s\n", message.c_str());
  std::abort();
}

template <class F> void call(Behaviour* b, const char* what, F&& f) {
  where_now = b->script_name() + (what[0] == '\xe3' ? "" : ".") + what + "（" + b->game_object().name + "）";
  Behaviour* saved = running;
  running = b;
  f();
  running = saved;
}
}  // namespace

// ================= スクリプトから呼ぶもの =================

GameObject* instantiate(const std::string& prefab, Vector3 position) {
  auto it = prefabs.find(prefab);
  if (it == prefabs.end()) fail("プレハブ「" + prefab + "」がありません（Project の Prefabs にある名前を書きます）");
  std::string saved = where_now;
  GameObject* go = create(it->second, next_id++);
  where_now = saved;
  if (!go) fail(error);
  EngineAccess::from_prefab(*go) = true;
  go->transform().position = position;
  added.push_back(go);
  if (it->second.kids.empty()) return go;
  std::vector<std::pair<const ObjectDef*, GameObject*>> made{{&it->second, go}};
  for (auto& k : it->second.kids) {
    GameObject* kid = create(k, next_id++);
    where_now = saved;
    if (!kid) fail(error);
    EngineAccess::from_prefab(*kid) = true;
    added.push_back(kid);
    made.push_back({&k, kid});
  }
  link(made);
  return go;
}
void destroy(GameObject* obj) {
  if (!obj) return;
  EngineAccess::destroy(*obj);
  for (Transform* c : obj->transform().children()) destroy(&c->game_object());  // 子も消える
}

// ---- Game Mode ----
namespace {
GameObject* alive_or_null(GameObject* o) { return o && !o->is_destroyed() ? o : nullptr; }
void put_at(GameObject* o, PlayerStart* at) {
  o->transform().set_world_position(at->transform().world_position());
  o->transform().set_world_euler_angles(at->transform().world_euler_angles());
}
GameObject* spawn_player(PlayerStart* at) {
  destroy(alive_or_null(player_));
  player_from = scenes[current].player_prefab;
  player_ = instantiate(player_from, at->transform().world_position());
  put_at(player_, at);
  return player_;
}
// 名前の PlayerStart。"" か、見つからないときは、いちばん上の有効なもの
PlayerStart* find_start(const std::string& name) {
  PlayerStart* first = nullptr;
  for (auto* list : {&objects, &added})
    for (auto* o : *list) {
      if (o->is_destroyed() || !o->active_in_hierarchy()) continue;
      auto* s = o->get_component<PlayerStart>();
      if (!s) continue;
      if (name.empty() || o->name == name) return s;
      if (!first) first = s;
    }
  if (!name.empty())
    Debug::log("PlayerStart「" + name + "」がシーン「" + scenes[current].name + "」にありません" +
               (first ? "（かわりに「" + first->game_object().name + "」から始めます）" : ""));
  return first;
}
// シーンに入ったとき: ルールを作り、PlayerStart にプレイヤーを出す。
// dont_destroy_on_load で残っているもの（同じプレハブ）はそのまま使い、プレイヤーは PlayerStart に動かす
void enter_game_mode() {
  const SceneDef& sc = scenes[current];
  if (!sc.mode_prefab.empty() && !(alive_or_null(mode_) && mode_from == sc.mode_prefab)) {
    destroy(alive_or_null(mode_));
    mode_from = sc.mode_prefab;
    auto d = prefabs.find(mode_from);
    mode_ = instantiate(mode_from, d == prefabs.end() ? Vector3() : Vector3(d->second.x, d->second.y, d->second.z));  // プレハブに書いた位置のまま
  }
  if (!sc.player_prefab.empty()) {
    if (PlayerStart* at = find_start(start_name_)) {
      if (alive_or_null(player_) && player_from == sc.player_prefab) {
        put_at(player_, at);
        if (auto* rb = player_->get_component<Rigidbody>()) rb->velocity = {};
      } else spawn_player(at);
    }
  }
  prune();
  objects.insert(objects.end(), added.begin(), added.end());  // このフレームからかく
  added.clear();
}
}  // namespace

namespace GameMode {
GameObject* player() { return alive_or_null(player_); }
void set_player(GameObject* obj) { player_ = obj; }
GameObject* current() { return alive_or_null(mode_); }
const std::string& start_name() { return start_name_; }
void set_start_name(const std::string& name) { start_name_ = name; }
GameObject* respawn(const std::string& start) {
  const SceneDef& sc = scenes[::current];
  if (sc.player_prefab.empty())
    fail("シーン「" + sc.name + "」の「プレイヤー」のプレハブが決まっていません（何も選んでいないときのインスペクターの Game Mode で選びます）");
  PlayerStart* at = find_start(start.empty() ? start_name_ : start);
  if (!at) fail("シーン「" + sc.name + "」に PlayerStart がありません（ヒエラルキーの ＋ から置きます）");
  return spawn_player(at);
}
}  // namespace GameMode

void dont_destroy_on_load(GameObject* obj) {
  if (obj) EngineAccess::persistent(obj->transform().root().game_object()) = true;  // 親ごと残す
}

// ================= 親子と、ワールドの位置・回転・大きさ =================

namespace {
// 回転の計算（euler_angles は z → x → y の順にまわす）。z だけの回転どうしは足し算で済ませる（2D と同じ値になるように）
namespace rot3 {
const float K = 3.14159265f / 180;
Vector3 turn(Vector3 e, Vector3 v) {
  float cz = std::cos(e.z * K), sz = std::sin(e.z * K);
  v = {v.x * cz - v.y * sz, v.x * sz + v.y * cz, v.z};
  float cx = std::cos(e.x * K), sx = std::sin(e.x * K);
  v = {v.x, v.y * cx - v.z * sx, v.y * sx + v.z * cx};
  float cy = std::cos(e.y * K), sy = std::sin(e.y * K);
  return {v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy};
}
// 親の回転 e でまわす（回転がなければそのまま）
Vector3 apply(Vector3 e, Vector3 v) { return e.x == 0 && e.y == 0 && e.z == 0 ? v : turn(e, v); }
// 逆にまわす（y → x → z の順に、反対の向きへ）
Vector3 inverse(Vector3 e, Vector3 v) {
  if (e.x == 0 && e.y == 0 && e.z == 0) return v;
  float cy = std::cos(e.y * K), sy = std::sin(e.y * K);
  v = {v.x * cy - v.z * sy, v.y, v.x * sy + v.z * cy};
  float cx = std::cos(e.x * K), sx = std::sin(e.x * K);
  v = {v.x, v.y * cx + v.z * sx, -v.y * sx + v.z * cx};
  float cz = std::cos(e.z * K), sz = std::sin(e.z * K);
  return {v.x * cz + v.y * sz, -v.x * sz + v.y * cz, v.z};
}
struct M3 { float m[9]; };
M3 matrix(Vector3 e) {
  float cx = std::cos(e.x * K), sx = std::sin(e.x * K), cy = std::cos(e.y * K), sy = std::sin(e.y * K);
  float cz = std::cos(e.z * K), sz = std::sin(e.z * K);
  return {{cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
           cx * sz, cx * cz, -sx,
           -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx}};
}
M3 mul(const M3& a, const M3& b, bool transpose_a) {
  M3 r{};
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 3; j++) {
      float v = 0;
      for (int k = 0; k < 3; k++) v += (transpose_a ? a.m[k * 3 + i] : a.m[i * 3 + k]) * b.m[k * 3 + j];
      r.m[i * 3 + j] = v;
    }
  return r;
}
Vector3 euler(const M3& m) {
  float s = std::clamp(-m.m[5], -1.0f, 1.0f);
  float x = std::asin(s), y, z;
  if (std::fabs(s) < 0.99999f) { y = std::atan2(m.m[2], m.m[8]); z = std::atan2(m.m[3], m.m[4]); }
  else { y = std::atan2(-m.m[6], m.m[0]); z = 0; }
  return {x / K, y / K, z / K};
}
// 親の回転 p の中で l だけまわした、ワールドの回転
Vector3 combine(Vector3 p, Vector3 l) {
  return p.x == 0 && p.y == 0 && l.x == 0 && l.y == 0 ? Vector3{0, 0, p.z + l.z} : euler(mul(matrix(p), matrix(l), false));
}
// ワールドの回転 w になるような、親の回転 p から見た回転
Vector3 local(Vector3 p, Vector3 w) {
  return p.x == 0 && p.y == 0 && w.x == 0 && w.y == 0 ? Vector3{0, 0, w.z - p.z} : euler(mul(matrix(p), matrix(w), true));
}
}  // namespace rot3
float div0(float a, float b) { return std::fabs(b) < 1e-12f ? 0 : a / b; }
}  // namespace

bool GameObject::active_in_hierarchy() const {
  return active && (!transform_->parent() || transform_->parent()->game_object().active_in_hierarchy());
}

// アンカーの点（効かないときは (0, 0)）と、伸ばしたときの幅・高さ
static Vector3 anchor_point(const Transform& t) {
  if (t.parent() || (t.anchor == Anchor::TopLeft && t.stretch == Stretch::None)) return {};
  int a = int(t.anchor), st = int(t.stretch);
  float ax = (st & 1) ? 0.5f : float(a % 3) * 0.5f, ay = (st & 2) ? 0.5f : float(a / 3) * 0.5f;
  return {ax * Screen::WIDTH, ay * Screen::HEIGHT, 0};
}
static float stretch_w(const Transform& t, float w) { return !t.parent() && (int(t.stretch) & 1) ? Screen::WIDTH + w : w; }
static float stretch_h(const Transform& t, float h) { return !t.parent() && (int(t.stretch) & 2) ? Screen::HEIGHT + h : h; }

void Transform::world(Vector3& pos, Vector3& e, Vector3& k) const {
  if (!parent_) { pos = position + anchor_point(*this); e = euler_angles(); k = scale; return; }
  Vector3 pp, pe, ps;
  parent_->world(pp, pe, ps);
  k = {ps.x * scale.x, ps.y * scale.y, ps.z * scale.z};
  pos = pp + rot3::apply(pe, Vector3{position.x * ps.x, position.y * ps.y, position.z * ps.z});
  e = rot3::combine(pe, euler_angles());
}
Vector3 Transform::world_position() const { Vector3 p, e, k; world(p, e, k); return p; }
void Transform::set_world_position(Vector3 v) {
  if (!parent_) { position = v - anchor_point(*this); return; }
  Vector3 pp, pe, ps;
  parent_->world(pp, pe, ps);
  Vector3 d = rot3::inverse(pe, v - pp);
  position = {div0(d.x, ps.x), div0(d.y, ps.y), div0(d.z, ps.z)};
}
Vector3 Transform::world_euler_angles() const { Vector3 p, e, k; world(p, e, k); return e; }
void Transform::set_world_euler_angles(Vector3 v) {
  if (!parent_) { set_euler_angles(v); return; }
  Vector3 pp, pe, ps;
  parent_->world(pp, pe, ps);
  set_euler_angles(rot3::local(pe, v));
}
float Transform::world_rotation() const { return world_euler_angles().z; }
void Transform::set_world_rotation(float r) { Vector3 e = world_euler_angles(); set_world_euler_angles({e.x, e.y, r}); }
Vector3 Transform::world_scale() const { Vector3 p, e, k; world(p, e, k); return k; }
Vector3 Transform::transform_point(Vector3 v) const {
  Vector3 p, e, k;
  world(p, e, k);
  return p + rot3::apply(e, Vector3{v.x * k.x, v.y * k.y, v.z * k.z});
}
Vector3 Transform::inverse_transform_point(Vector3 v) const {
  Vector3 p, e, k;
  world(p, e, k);
  Vector3 d = rot3::inverse(e, v - p);
  return {div0(d.x, k.x), div0(d.y, k.y), div0(d.z, k.z)};
}
void Transform::look_at(Vector3 target) {
  Vector3 d = target - world_position();
  float h = std::sqrt(d.x * d.x + d.z * d.z);
  if (h < 1e-6f && std::fabs(d.y) < 1e-6f) return;
  set_world_euler_angles({std::atan2(-d.y, h) * 180 / 3.14159265f, std::atan2(d.x, d.z) * 180 / 3.14159265f, 0});
}
Vector3 Transform::forward() const { return rot3::turn(world_euler_angles(), Vector3::forward()); }
Vector3 Transform::right() const { return rot3::turn(world_euler_angles(), Vector3::right()); }
Vector3 Transform::up() const { return rot3::turn(world_euler_angles(), Vector3::up()); }

Transform& Transform::root() {
  Transform* t = this;
  while (t->parent_) t = t->parent_;
  return *t;
}
Transform* Transform::get_child(int index) const {
  if (index < 0 || index >= child_count())
    fail("「" + game_object().name + "」の子は " + std::to_string(child_count()) + " 個です（0 から数えます）");
  return children_[index];
}
Transform* Transform::find(const std::string& path) const {
  const Transform* t = this;
  for (auto& name : split(path, '/')) {
    const Transform* next = nullptr;
    for (Transform* c : t->children_)
      if (!c->game_object().is_destroyed() && c->game_object().name == name) { next = c; break; }
    if (!next) return nullptr;
    t = next;
  }
  return const_cast<Transform*>(t);
}
void Transform::set_parent(Transform* p, bool keep_world) {
  if (game_object().is_destroyed() || parent_ == p) return;
  if (p) {
    if (p->game_object().is_destroyed()) fail("「" + p->game_object().name + "」は destroy されているので、親にできません");
    if (is_inside(p, this))
      fail(p == this ? "「" + game_object().name + "」を自分の子にはできません"
                     : "「" + game_object().name + "」を、自分の子孫の「" + p->game_object().name + "」の子にはできません");
  }
  Vector3 wp, we, ws;
  world(wp, we, ws);
  if (parent_) parent_->children_.erase(std::remove(parent_->children_.begin(), parent_->children_.end(), this), parent_->children_.end());
  parent_ = p;
  if (p) p->children_.push_back(this);
  if (!keep_world) return;
  set_world_euler_angles(we);
  if (p) {
    Vector3 ps = p->world_scale();
    scale = {div0(ws.x, ps.x), div0(ws.y, ps.y), div0(ws.z, ps.z)};
  } else scale = ws;
  set_world_position(wp);
}

namespace SceneManager {
void load_scene(const std::string& name, const std::string& start) {
  int i = scene_index(name);
  if (i < 0) {
    std::string names;
    for (auto& sc : scenes) names += (names.empty() ? "" : "・") + sc.name;
    fail("シーン「" + name + "」がありません（Project の Scenes にある名前を書きます。いまあるのは " + names + "）");
  }
  pending_scene = i;
  pending_start_name = start;
}
const std::string& current_scene() {
  static const std::string none;
  return current < 0 ? none : scenes[current].name;
}
}  // namespace SceneManager

namespace Save {
namespace {
// いまのスロットのキー
std::string slot_key(const std::string& key) {
  return save_slot == 0 && (key.empty() || key[0] != '@') ? key : "@" + std::to_string(save_slot) + ":" + key;
}
const std::string* get(const std::string& key) {
  auto it = save_data.find(slot_key(key));
  return it == save_data.end() ? nullptr : &it->second;
}
void put_value(const std::string& key, const std::string& value) {
  save_data[slot_key(key)] = value;
  save_dirty = true;
}
}  // namespace
// save_data のキーのスロット
int slot_of(const std::string& k) {
  if (k.empty() || k[0] != '@') return 0;
  auto c = k.find(':');
  if (c == std::string::npos || c < 2 || c > 4) return 0;
  int n = 0;
  for (std::size_t i = 1; i < c; i++) {
    if (k[i] < '0' || k[i] > '9') return 0;
    n = n * 10 + (k[i] - '0');
  }
  return n <= MAX_SLOT ? n : 0;
}
int slot() { return save_slot; }
void set_slot(int slot) { save_slot = std::clamp(slot, 0, MAX_SLOT); }
std::vector<int> slots() {
  std::set<int> s;
  for (auto& [k, v] : save_data) s.insert(slot_of(k));
  return {s.begin(), s.end()};
}
bool has_slot(int slot) {
  for (auto& [k, v] : save_data) if (slot_of(k) == slot) return true;
  return false;
}
void delete_slot(int slot) {
  for (auto it = save_data.begin(); it != save_data.end();) {
    if (slot_of(it->first) == slot) { it = save_data.erase(it); save_dirty = true; }
    else ++it;
  }
}
void set_int(const std::string& key, int value) { put_value(key, std::to_string(value)); }
int get_int(const std::string& key, int default_value) {
  auto* s = get(key);
  if (!s) return default_value;
  char* end = nullptr;
  double v = std::strtod(s->c_str(), &end);
  return end != s->c_str() && std::isfinite(v) ? int(v) : default_value;
}
void set_float(const std::string& key, float value) { put_value(key, fmt(value)); }
float get_float(const std::string& key, float default_value) {
  auto* s = get(key);
  if (!s) return default_value;
  char* end = nullptr;
  float v = std::strtof(s->c_str(), &end);
  return end != s->c_str() && std::isfinite(v) ? v : default_value;
}
void set_string(const std::string& key, const std::string& value) { put_value(key, value); }
std::string get_string(const std::string& key, const std::string& default_value) {
  auto* s = get(key);
  return s ? *s : default_value;
}
bool has_key(const std::string& key) { return get(key) != nullptr; }
void delete_key(const std::string& key) {
  if (save_data.erase(slot_key(key))) save_dirty = true;
}
void delete_all() {
  if (!save_data.empty()) save_dirty = true;
  save_data.clear();
}
}  // namespace Save
GameObject* find(const std::string& name) {
  for (auto* o : alive()) if (o->name == name) return o;
  return nullptr;
}
GameObject* find_with_tag(const std::string& tag) {
  for (auto* o : alive()) if (o->has_tag(tag)) return o;
  return nullptr;
}
namespace gd {
std::vector<GameObject*> live_objects() { return alive(); }
}  // namespace gd

std::vector<GameObject*> find_all_with_tag(const std::string& tag) {
  std::vector<GameObject*> v;
  for (auto* o : alive()) if (o->has_tag(tag)) v.push_back(o);
  return v;
}

// ---- タグ（"Enemy,Enemy.Flying" のように , でつなぐ。. は階層）----
namespace {
std::string trim(const std::string& s) {
  size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  return a == std::string::npos ? std::string() : s.substr(a, b - a + 1);
}
std::vector<std::string> split_tags(const std::string& tags) {
  std::vector<std::string> v;
  for (auto& t : split(tags, ',')) {
    std::string x = trim(t);
    if (!x.empty()) v.push_back(x);
  }
  return v;
}
std::string join_tags(const std::vector<std::string>& v) {
  std::string s;
  for (auto& t : v) s += (s.empty() ? "" : ",") + t;
  return s;
}
}  // namespace
std::vector<std::string> GameObject::tags() const { return split_tags(tag); }
// "Enemy" は "Enemy" と "Enemy.Flying" に当たる（"EnemyBoss" には当たらない）
bool GameObject::has_tag(const std::string& t0) const {
  std::string t = trim(t0);
  if (t.empty()) return false;
  for (auto& x : split_tags(tag))
    if (x == t || (x.size() > t.size() && x[t.size()] == '.' && x.compare(0, t.size(), t) == 0)) return true;
  return false;
}
void GameObject::add_tag(const std::string& t0) {
  std::string t = trim(t0);
  auto v = split_tags(tag);
  if (!t.empty() && t.find(',') == std::string::npos && std::find(v.begin(), v.end(), t) == v.end()) v.push_back(t);
  tag = join_tags(v);
}
void GameObject::remove_tag(const std::string& t0) {
  std::string t = trim(t0);
  auto v = split_tags(tag);
  v.erase(std::remove(v.begin(), v.end(), t), v.end());
  tag = join_tags(v);
}

// ---- レイヤー ----
namespace {
int layer_index(const std::string& name) {
  for (size_t i = 0; i < layer_names.size(); i++)
    if (layer_names[i] == name) return int(i);
  std::string names;
  for (auto& n : layer_names) names += (names.empty() ? "" : "・") + n;
  fail("レイヤー「" + name + "」がありません（プロジェクトの設定にある名前を書きます。いまあるのは " + names + "）");
  return 0;
}
unsigned char response(Collider* a, Collider* b) {
  return response_table[EngineAccess::layer(*a) * MAX_LAYERS + EngineAccess::layer(*b)];
}
}  // namespace
// ---- 画像 ----
namespace {
int find_image(const std::string& name) {
  for (size_t i = 0; i < images.size(); i++)
    if (images[i].name == name) return int(i);
  return -1;
}
}  // namespace
namespace {
// ない画像の名前ならエラー（"" はよい）
void require_image(const std::string& name) {
  if (name.empty() || find_image(name) >= 0) return;
  if (images.empty()) fail("画像「" + name + "」がありません（コンテンツブラウザの ＋ 追加 で画像をインポートします）");
  std::string names;
  for (auto& im : images) names += (names.empty() ? "" : "・") + im.name;
  fail("画像「" + name + "」がありません（コンテンツブラウザにある名前を書きます。いまあるのは " + names + "）");
}
}  // namespace
void Sprite::set_image(const std::string& name) {
  require_image(name);
  image_ = name;
}
Vector2 Sprite::image_size() const {
  int i = find_image(image_);
  return i < 0 ? Vector2{0, 0} : Vector2{float(images[i].w), float(images[i].h)};
}
// ---- アニメ（Flipbook）----
void Flipbook::play(const std::string& name) {
  if (name.empty()) { playing_ = false; current_.clear(); return; }
  const AnimDef* a = find_anim(name);
  if (!a) {
    if (anims.empty()) fail("アニメ「" + name + "」がありません（コンテンツブラウザの ＋ 追加 →「新しいアニメ」で作ります）");
    std::string names;
    for (auto& x : anims) names += (names.empty() ? "" : "・") + x.name;
    fail("アニメ「" + name + "」がありません（コンテンツブラウザにある名前を書きます。いまあるのは " + names + "）");
  }
  if (current_ == name && playing_) return;
  current_ = name; time_ = 0; frame_ = 0; playing_ = true;
  apply_frame(*this, *a);
}
void Flipbook::play() {
  const AnimDef* a = find_anim(current_);
  if (!a || playing_) return;
  if (!a->loop && frame_ >= int(a->frames.size()) - 1) { time_ = 0; frame_ = 0; apply_frame(*this, *a); }  // 最後まで行っていたら最初から
  playing_ = true;
}
void Flipbook::stop() {
  playing_ = false;
  set_frame(0);
}
void Flipbook::set_frame(int f) {
  const AnimDef* a = find_anim(current_);
  if (!a || a->frames.empty()) { frame_ = 0; time_ = 0; return; }
  frame_ = std::clamp(f, 0, int(a->frames.size()) - 1);
  time_ = a->fps > 0 ? frame_ / a->fps : 0;
  apply_frame(*this, *a);
}
int Flipbook::frame_count() const {
  const AnimDef* a = find_anim(current_);
  return a ? int(a->frames.size()) : 0;
}
namespace {
// 1 フレームぶん進める（カメラのあと、かく前）
void advance_flipbooks(float dt) {
  for (auto* o : objects) {
    if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
    for (auto& c : EngineAccess::components(*o)) {
      auto* fb = dynamic_cast<Flipbook*>(c.get());
      if (!fb || !fb->is_playing()) continue;
      const AnimDef* a = find_anim(fb->current());
      if (!a || a->frames.empty() || a->fps <= 0) continue;
      int n = int(a->frames.size());
      float length = n / a->fps;
      float& t = EngineAccess::time(*fb);
      int& f = EngineAccess::frame(*fb);
      t += dt * fb->speed;
      if (a->loop) {
        t = std::fmod(t, length);
        if (t < 0) t += length;
        f = std::min(n - 1, int(t * a->fps));
      } else if (t >= length) {
        t = length; f = n - 1; EngineAccess::playing(*fb) = false;
      } else if (t <= 0 && fb->speed < 0) {
        t = 0; f = 0; EngineAccess::playing(*fb) = false;
      } else {
        f = std::min(n - 1, int(t * a->fps));
      }
      apply_frame(*fb, *a);
    }
  }
}
}  // namespace

const std::string& Collider::layer() const {
  static const std::string def = "Default";
  return layer_ >= 0 && layer_ < int(layer_names.size()) ? layer_names[layer_] : def;
}
void Collider::set_layer(const std::string& name) { layer_ = layer_index(name); }

void Tilemap::set_image(const std::string& name) {
  require_image(name);
  image_ = name;
}
const std::string& Tilemap::layer() const {
  static const std::string def = "Default";
  return layer_ >= 0 && layer_ < int(layer_names.size()) ? layer_names[layer_] : def;
}
void Tilemap::set_layer(const std::string& name) { layer_ = layer_index(name); }
Vector2 Tilemap::world_to_cell(Vector2 p) const {
  CellBox c = cells(*this);
  if (c.w <= 0 || c.h <= 0) return {-1, -1};
  return {std::floor((p.x - c.l) / c.w), std::floor((p.y - c.t) / c.h)};
}
Vector2 Tilemap::cell_to_world(int x, int y) const {
  CellBox c = cells(*this);
  return {c.l + (x + 0.5f) * c.w, c.t + (y + 0.5f) * c.h};
}

// ---- タイマー ----
int Behaviour::set_timer(float seconds, std::function<void()> fn, bool loop) {
  if (!fn) fail("set_timer に呼ぶ関数がありません");
  if (!std::isfinite(seconds)) fail("set_timer の秒数が数ではありません");
  float s = std::max(seconds, 0.0f);
  timers.push_back({next_timer++, this, s, s, loop, false, std::move(fn)});
  return timers.back().id;
}
void Behaviour::clear_timer(int timer) {
  for (auto& t : timers)
    if (t.id == timer) t.dead = true;
}
float Behaviour::get_timer_remaining(int timer) const {
  for (auto& t : timers)
    if (t.id == timer && !t.dead && !t.owner->game_object().is_destroyed()) return std::max(t.remain, 0.0f);
  return -1;
}
bool Behaviour::is_timer_active(int timer) const { return get_timer_remaining(timer) >= 0; }

namespace {
// 時間を進めて、時間になったタイマーを呼ぶ（このフレームに作られたタイマーは次のフレームから）
void run_timers(float dt) {
  size_t n = timers.size();
  for (size_t i = 0; i < n; i++) {
    // 呼んだ先で set_timer すると timers が動くので、毎回番号で取りなおす
    if (timers[i].dead || timers[i].owner->game_object().is_destroyed()) continue;
    timers[i].remain -= dt;
    if (timers[i].remain > 0) continue;
    if (timers[i].loop) timers[i].remain = std::max(timers[i].remain + timers[i].interval, 0.0f);  // 1 フレームに呼ぶのは 1 回まで
    else timers[i].dead = true;
    auto fn = timers[i].fn;  // 呼んでいるあいだに消えても大丈夫なように写す
    Behaviour* owner = timers[i].owner;
    call(owner, "のタイマー", [&] { fn(); });
  }
  timers.erase(std::remove_if(timers.begin(), timers.end(),
                              [](const TimerEntry& t) { return t.dead || t.owner->game_object().is_destroyed(); }),
               timers.end());
}
}  // namespace

// ---- Tween ----
namespace {
TweenEntry* find_tween(int id) {
  for (auto& t : tweens)
    if (t.id == id && !t.dead) return &t;
  return nullptr;
}
bool tween_gone(const TweenEntry& t) {
  return t.dead || (t.target && t.target->is_destroyed()) ||
         (t.kind == TweenKind::Value && t.owner && t.owner->game_object().is_destroyed());
}
TweenHandle start_tween(GameObject* target, TweenKind kind, Vector3 to, Color to_color, float seconds, Ease ease,
                        std::function<void(float)> set) {
  if (target && target->is_destroyed()) fail("「" + target->name + "」は destroy されているので、Tween できません");
  if (kind != TweenKind::Value && !target) fail("Tween するオブジェクトが nullptr です");
  if (kind == TweenKind::Value && !set) fail("Tween::value に呼ぶ関数がありません");
  if (!std::isfinite(seconds)) fail("Tween の秒数が数ではありません");
  // 同じオブジェクトの同じ種類の Tween は 1 つだけ（前のものは止める）
  if (target)
    for (auto& t : tweens)
      if (t.target == target && t.kind == kind) t.dead = true;
  TweenEntry e;
  e.id = next_tween++;
  e.target = target;
  e.owner = running;
  e.kind = kind;
  e.to = to;
  e.to_color = to_color;
  e.duration = std::max(seconds, 0.0f);
  e.ease = ease;
  e.set = std::move(set);
  if (kind == TweenKind::Value) { e.from = {to.x, 0, 0}; e.to = {to.y, 0, 0}; }  // value は x から x へ
  tweens.push_back(std::move(e));
  return TweenHandle{tweens.back().id};
}
// いまの値を覚える（待ち時間が終わって動き始めるとき）
void tween_capture(TweenEntry& t) {
  switch (t.kind) {
    case TweenKind::Move: t.from = t.target->transform().position; break;
    case TweenKind::Rotate: t.from = {0, 0, t.target->transform().rotation}; break;
    case TweenKind::Scale: t.from = t.target->transform().scale; break;
    case TweenKind::Color:
      if (auto sh = t.target->get_component<Shape>()) t.from_color = sh->color;
      else if (auto sp = t.target->get_component<Sprite>()) t.from_color = sp->color;
      else if (auto lb = t.target->get_component<Label>()) t.from_color = lb->color;
      else t.from_color = WHITE;
      break;
    case TweenKind::Value: break;
  }
}
float lerp_f(float x, float y, float k) { return x + (y - x) * k; }
void tween_apply(TweenEntry& t, float k) {
  Vector3 a = t.from, b = t.to;
  switch (t.kind) {
    case TweenKind::Move: t.target->transform().position = {lerp_f(a.x, b.x, k), lerp_f(a.y, b.y, k), lerp_f(a.z, b.z, k)}; break;
    case TweenKind::Rotate: t.target->transform().rotation = lerp_f(a.z, b.z, k); break;
    case TweenKind::Scale: t.target->transform().scale = {lerp_f(a.x, b.x, k), lerp_f(a.y, b.y, k), lerp_f(a.z, b.z, k)}; break;
    case TweenKind::Color: {
      Color c0 = t.from_color, c1 = t.to_color;
      // C# の MathF.Round と同じ（ちょうど半分は偶数へ）
      Color c(int(std::nearbyint(lerp_f(c0.r(), c1.r(), k))), int(std::nearbyint(lerp_f(c0.g(), c1.g(), k))),
              int(std::nearbyint(lerp_f(c0.b(), c1.b(), k))));
      if (auto sh = t.target->get_component<Shape>()) sh->color = c;
      if (auto sp = t.target->get_component<Sprite>()) sp->color = c;
      if (auto lb = t.target->get_component<Label>()) lb->color = c;
      break;
    }
    case TweenKind::Value: {
      auto set = t.set;  // 呼んでいるあいだに tweens が動いても大丈夫なように写す
      set(lerp_f(a.x, b.x, k));
      break;
    }
  }
}
template <class F> void tween_call(Behaviour* owner, const char* what, F&& f) {
  if (owner) call(owner, what, f);
  else f();
}
// 時間を進めて値を変える（このフレームに作られた Tween は次のフレームから）
void run_tweens(float dt) {
  size_t n = tweens.size();
  for (size_t i = 0; i < n; i++) {
    // 呼んだ先で Tween を作ると tweens が動くので、毎回番号で取りなおす
    if (tween_gone(tweens[i])) continue;
    if (tweens[i].fresh) { tweens[i].fresh = false; continue; }
    TweenEntry* t = &tweens[i];
    float step = dt;
    if (!t->started) {
      t->delay_left -= step;
      if (t->delay_left > 0) continue;
      step = -t->delay_left;  // 待ち時間をこえた分は進める
      t->started = true;
      tween_capture(*t);
    }
    t->elapsed += step;
    bool finished = false;
    if (t->elapsed >= t->duration) {
      t->played++;
      if (t->loops < 0 || t->played < t->loops) {
        t->elapsed = t->duration > 0 ? std::min(t->elapsed - t->duration, t->duration) : 0;
        if (t->yoyo) { std::swap(t->from, t->to); std::swap(t->from_color, t->to_color); }
      } else {
        finished = true;
      }
    }
    float k = finished ? 1 : Tween::evaluate(t->ease, t->duration > 0 ? t->elapsed / t->duration : 1);
    Behaviour* owner = t->owner;
    tween_call(owner, "の Tween", [&] { tween_apply(tweens[i], k); });
    if (finished) {
      tweens[i].dead = true;
      if (auto done = tweens[i].done) tween_call(owner, "の Tween の on_complete", [&] { done(); });
    }
  }
  tweens.erase(std::remove_if(tweens.begin(), tweens.end(), tween_gone), tweens.end());
}
}  // namespace

TweenHandle TweenHandle::delay(float seconds) const {
  if (auto t = find_tween(id); t && !t->started) t->delay_left = std::isfinite(seconds) ? std::max(seconds, 0.0f) : 0;
  return *this;
}
TweenHandle TweenHandle::loop(int count, bool yoyo) const {
  if (auto t = find_tween(id)) { t->loops = count < 0 ? -1 : std::max(count, 1); t->yoyo = yoyo; }
  return *this;
}
TweenHandle TweenHandle::on_complete(std::function<void()> fn) const {
  if (auto t = find_tween(id)) t->done = std::move(fn);
  return *this;
}
void TweenHandle::cancel() const {
  if (auto t = find_tween(id)) t->dead = true;
}
bool TweenHandle::is_active() const {
  auto t = find_tween(id);
  return t && !tween_gone(*t);
}

namespace Tween {
TweenHandle move(GameObject* obj, Vector3 to, float seconds, Ease ease) {
  return start_tween(obj, TweenKind::Move, to, {}, seconds, ease, nullptr);
}
TweenHandle rotate(GameObject* obj, float to, float seconds, Ease ease) {
  return start_tween(obj, TweenKind::Rotate, {0, 0, to}, {}, seconds, ease, nullptr);
}
TweenHandle scale(GameObject* obj, Vector3 to, float seconds, Ease ease) {
  return start_tween(obj, TweenKind::Scale, to, {}, seconds, ease, nullptr);
}
TweenHandle color(GameObject* obj, Color to, float seconds, Ease ease) {
  return start_tween(obj, TweenKind::Color, {}, to, seconds, ease, nullptr);
}
TweenHandle value(float from, float to, float seconds, std::function<void(float)> set, Ease ease) {
  return start_tween(nullptr, TweenKind::Value, {from, to, 0}, {}, seconds, ease, std::move(set));
}
void cancel(GameObject* obj) {
  for (auto& t : tweens)
    if (t.target == obj) t.dead = true;
}
float evaluate(Ease ease, float t) {
  t = std::clamp(t, 0.0f, 1.0f);
  const float c1 = 1.70158f, c3 = c1 + 1, c4 = 2 * 3.14159265358979f / 3;
  switch (ease) {
    case Ease::InQuad: return t * t;
    case Ease::OutQuad: return 1 - (1 - t) * (1 - t);
    case Ease::InOutQuad: return t < 0.5f ? 2 * t * t : 1 - (2 - 2 * t) * (2 - 2 * t) / 2;
    case Ease::InCubic: return t * t * t;
    case Ease::OutCubic: { float u = 1 - t; return 1 - u * u * u; }
    case Ease::InOutCubic: { if (t < 0.5f) return 4 * t * t * t; float u = 2 - 2 * t; return 1 - u * u * u / 2; }
    case Ease::InBack: return c3 * t * t * t - c1 * t * t;
    case Ease::OutBack: { float u = t - 1; return 1 + c3 * u * u * u + c1 * u * u; }
    case Ease::OutBounce: {
      const float n = 7.5625f, d = 2.75f;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) { t -= 1.5f / d; return n * t * t + 0.75f; }
      if (t < 2.5f / d) { t -= 2.25f / d; return n * t * t + 0.9375f; }
      t -= 2.625f / d;
      return n * t * t + 0.984375f;
    }
    case Ease::OutElastic: return t == 0 ? 0 : t == 1 ? 1 : std::pow(2.0f, -10 * t) * std::sin((t * 10 - 0.75f) * c4) + 1;
    default: return t;
  }
}
}  // namespace Tween

// ---- カメラ ----
GameObject* Camera::target() const {
  if (target_ && !target_->is_destroyed()) return target_;
  target_ = follow_name_.empty() ? nullptr : find(follow_name_);
  return target_;
}
Camera* Camera::current() {
  if (view_override) {
    GameObject& o = view_override->game_object();
    if (!o.is_destroyed() && o.active_in_hierarchy()) return view_override;
  }
  for (auto* o : objects)
    if (o->active_in_hierarchy() && !o->is_destroyed())
      if (auto* c = o->get_component<Camera>()) return c;
  return nullptr;
}
namespace {
Pose camera_pose(Camera* c) {
  if (!c) return is_3d ? Pose{{0, 1, -10}, {}, 60} : Pose{{Screen::WIDTH / 2.0f, Screen::HEIGHT / 2.0f, 0}, {}, 60};
  auto& t = c->transform();
  Vector3 p, e, k;
  EngineAccess::world(t, p, e, k);
  return {p, e, c->fov, is_3d && c->orthographic ? std::max(0.01f, c->ortho_width) / 2 * Screen::HEIGHT / Screen::WIDTH : 0};
}
// いま映している見え方（切りかえの途中なら、前のカメラとのあいだ）
Pose view_pose() {
  Pose to = camera_pose(Camera::current());
  if (!blending) return to;
  float k = std::clamp(blend_elapsed / blend_time, 0.0f, 1.0f);
  k = k * k * (3 - 2 * k);
  auto angle = [k](float a, float b) { return a + (std::fmod(std::fmod(b - a, 360.0f) + 540.0f, 360.0f) - 180) * k; };
  return {Vector3::lerp(blend_from.pos, to.pos, k),
          {angle(blend_from.rot.x, to.rot.x), angle(blend_from.rot.y, to.rot.y), angle(blend_from.rot.z, to.rot.z)},
          blend_from.fov + (to.fov - blend_from.fov) * k,
          // 正投影どうしは幅もなめらかに。透視と正投影のあいだは、半分の所で切りかわる
          blend_from.ortho > 0 && to.ortho > 0 ? blend_from.ortho + (to.ortho - blend_from.ortho) * k : k < 0.5f ? blend_from.ortho : to.ortho};
}
}  // namespace
void Camera::switch_to(Camera* camera, float blend) {
  if (!camera) fail("Camera::switch_to に nullptr が渡されました");
  Pose from = view_pose();
  view_override = camera;
  blending = blend > 0 && std::isfinite(blend);
  if (blending) { blend_from = from; blend_time = blend; blend_elapsed = 0; }
}
namespace {
// 追いかける相手のいるカメラを動かす（物理のあと。2D の limit_bounds もここ）
void move_cameras(float dt) {
  for (auto* o : objects) {
    if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
    auto* c = o->get_component<Camera>();
    if (!c) continue;
    auto& t = c->transform();
    if (GameObject* target = c->target()) {
      Vector3 goal = target->transform().world_position() + c->offset;
      Vector3 now = t.world_position();
      if (!is_3d) goal.z = now.z;
      bool& snapped = EngineAccess::snapped(*c);
      float k = !snapped || c->lag <= 0 ? 1 : 1 - std::exp(-dt / c->lag);
      snapped = true;
      t.set_world_position(Vector3::lerp(now, goal, k));
      if (is_3d && c->look_at_target) t.look_at(target->transform().world_position());
    }
    if (!is_3d && c->limit_bounds) {
      auto fit = [](float v, float lo, float hi, float half) { return hi - lo <= half * 2 ? (lo + hi) / 2 : std::clamp(v, lo + half, hi - half); };
      Vector3 now = t.world_position();
      t.set_world_position({fit(now.x, c->bounds_min.x, c->bounds_max.x, Screen::WIDTH / 2.0f),
                            fit(now.y, c->bounds_min.y, c->bounds_max.y, Screen::HEIGHT / 2.0f), now.z});
    }
  }
  if (blending && (blend_elapsed += dt) >= blend_time) blending = false;
  if (shake_left > 0) shake_left -= dt;
}
// 揺れのずれ（だんだん小さくなる。乱数は使わない）
Vector3 shake_offset() {
  if (shake_left <= 0) return {};
  float k = shake_strength * (shake_left / shake_time), t = elapsed_time;
  return {k * std::sin(t * 71.3f), k * std::sin(t * 89.7f + 1.7f), is_3d ? k * std::sin(t * 61.1f + 3.1f) : 0};
}
// 描画に使う見え方（揺れを足したもの）
Pose draw_pose() {
  Pose p = view_pose();
  p.pos = p.pos + shake_offset();
  return p;
}
}  // namespace
void Camera::shake(float strength, float seconds) {
  if (!std::isfinite(strength) || !std::isfinite(seconds) || strength <= 0 || seconds <= 0) { shake_left = 0; return; }
  shake_strength = strength; shake_time = seconds; shake_left = seconds;
}

namespace Input {
bool get_key(Key k) { return keys_down >> int(k) & 1; }
bool get_key_down(Key k) { return keys_pressed >> int(k) & 1; }
float horizontal() {
  float v = float(get_key(Key::Right) || get_key(Key::D) || get_key(Key::PadRight)) - float(get_key(Key::Left) || get_key(Key::A) || get_key(Key::PadLeft));
  return v != 0 ? v : stick.x;
}
float vertical() {
  float v = float(get_key(Key::Down) || get_key(Key::S) || get_key(Key::PadDown)) - float(get_key(Key::Up) || get_key(Key::W) || get_key(Key::PadUp));
  return v != 0 ? v : stick.y;
}
Vector2 left_stick() { return stick; }
static const ActionDef& action(const std::string& name) {
  for (const auto& a : actions) if (a.name == name) return a;
  if (actions.empty()) fail("入力アクション「" + name + "」がありません（何も選んでいないときのインスペクター →「入力」で作ります）");
  std::string names;
  for (const auto& a : actions) names += (names.empty() ? "" : "・") + a.name;
  fail("入力アクション「" + name + "」がありません（プロジェクトの設定の「入力」にある名前を書きます。いまあるのは " + names + "）");
  return actions[0];
}
bool get_action(const std::string& name) { return action(name).held; }
bool get_action_down(const std::string& name) { return action(name).pressed; }
bool get_action_up(const std::string& name) { const auto& a = action(name); return a.was && !a.held; }
float get_axis(const std::string& name) { return action(name).value; }
Vector2 mouse_position() { return mouse; }
bool get_mouse_button() { return mouse_flags & 1; }
bool get_mouse_button_down() { return mouse_flags & 2; }
bool mouse_over_ui() { return mouse_over_ui_; }
}  // namespace Input

namespace Time {
float delta_time() { return delta; }
float elapsed() { return elapsed_time; }
int frame_count() { return frames; }
}  // namespace Time

// ---- 音 ----
namespace {
int find_clip(const std::string& name) {
  for (size_t i = 0; i < clips.size(); i++)
    if (clips[i].name == name) return int(i);
  return -1;
}
// ない音の名前ならエラー（"" は -1）
int clip_index_of(const std::string& name) {
  if (name.empty()) return -1;
  int i = find_clip(name);
  if (i >= 0) return i;
  if (clips.empty()) fail("音「" + name + "」がありません（コンテンツブラウザの ＋ 追加 で音をインポートします）");
  std::string names;
  for (auto& c : clips) names += (names.empty() ? "" : "・") + c.name;
  fail("音「" + name + "」がありません（コンテンツブラウザにある名前を書きます。いまあるのは " + names + "）");
  return -1;
}
float clamp01(float v) { return std::isfinite(v) ? std::clamp(v, 0.0f, 1.0f) : 0; }
float safe_pitch(float p) { return std::isfinite(p) ? std::clamp(p, 0.1f, 4.0f) : 1; }
VoiceEntry* find_voice(int id) {
  if (id == 0) return nullptr;
  for (auto& v : voices)
    if (v.id == id) return &v;
  return nullptr;
}

// 音量と左右（-1 左〜1 右）。AudioSource の spatial と play_at は、聞く位置（カメラ）からの距離で小さくする
void voice_level(const VoiceEntry& v, float& vol, float& pan) {
  pan = 0;
  if (v.music) { vol = music_volume_; return; }
  vol = v.scale;
  bool has = v.has_at;
  Vector3 pos = v.at;
  float mn = is_3d ? 2 : 100, mx = is_3d ? 30 : 600;
  if (auto* s = v.source) {
    vol *= clamp01(s->volume);
    if (s->spatial) { has = true; pos = s->transform().world_position(); mn = s->min_distance; mx = s->max_distance; }
  }
  if (!has) return;
  Pose pose = view_pose();
  Vector3 d = pos - pose.pos;
  if (!is_3d) d.z = 0;
  float dist = d.length();
  if (!std::isfinite(mn) || mn < 0) mn = 0;
  if (!std::isfinite(mx) || mx <= mn) mx = mn + 0.001f;
  float k = dist <= mn ? 1 : dist >= mx ? 0 : 1 - (dist - mn) / (mx - mn);
  if (is_3d) {
    Vector3 right = rot3::turn(pose.rot, Vector3::right());
    pan = dist > 0.0001f ? Vector3::dot(d, right) / dist : 0;
  } else {
    pan = d.x / mx;
  }
  pan = std::clamp(pan, -1.0f, 1.0f) * 0.8f;
  vol = vol * k;
}
void stop_voice(int id, float fade) {
  auto it = std::find_if(voices.begin(), voices.end(), [id](const VoiceEntry& v) { return v.id == id; });
  if (it == voices.end()) return;
  if (it->source && EngineAccess::voice(*it->source) == id) EngineAccess::voice(*it->source) = 0;
  voices.erase(it);
  if (music_voice == id) music_voice = 0;
  put({OP_STOP, float(id), std::isfinite(fade) ? std::max(fade, 0.0f) : 0.0f});
}
int start_voice(int clip, float scale, float pitch, bool loop, AudioSource* src, const Vector3* at_pos, float fade, bool is_music = false) {
  // 多すぎるときは、いちばん古いもの（BGM でないもの）を止める
  if (int(voices.size()) >= MAX_VOICES)
    for (auto& v : voices)
      if (!v.music) { stop_voice(v.id, 0); break; }
  VoiceEntry v;
  v.id = next_voice++;
  v.clip = clip;
  v.scale = clamp01(scale);
  v.pitch = safe_pitch(pitch);
  v.loop = loop;
  v.music = is_music;
  v.source = src;
  if (at_pos) { v.has_at = true; v.at = *at_pos; }
  v.end = loop ? INFINITY : double(elapsed_time + clips[clip].dur / v.pitch);
  float vol, pan;
  voice_level(v, vol, pan);
  v.sent_volume = vol; v.sent_pan = pan; v.sent_pitch = v.pitch;
  voices.push_back(v);
  put({OP_PLAY, float(v.id), float(clip), vol, v.pitch, loop ? 1.0f : 0.0f, pan, fade});
  return v.id;
}
void play_clip(const std::string& name, float volume, float pitch, AudioSource* src, const Vector3* at_pos) {
  int i = clip_index_of(name);
  if (i >= 0) start_voice(i, volume, pitch, false, src, at_pos, 0);
}

// 1 フレームの終わり: 終わった音を外し、AudioSource の再生（play_on_start）・停止と、音量・左右の変化を送る
void update_audio() {
  for (auto* o : objects)
    for (auto& c : EngineAccess::components(*o))
      if (auto* a = dynamic_cast<AudioSource*>(c.get())) {
        bool active = !o->is_destroyed() && o->active_in_hierarchy();
        bool& was = EngineAccess::was_active(*a);
        if (active && !was && a->play_on_start && !a->clip().empty()) a->play();
        else if (!active && was && EngineAccess::voice(*a) != 0) a->stop();
        was = active;
      }
  for (size_t i = 0; i < voices.size();) {
    VoiceEntry& v = voices[i];
    if (v.source && (v.source->game_object().is_destroyed() || !v.source->game_object().active_in_hierarchy())) { stop_voice(v.id, 0.05f); continue; }
    if (!v.loop && elapsed_time >= v.end) {
      if (v.source && EngineAccess::voice(*v.source) == v.id) EngineAccess::voice(*v.source) = 0;
      voices.erase(voices.begin() + i);
      continue;
    }
    if (v.main && v.source && safe_pitch(v.source->pitch) != v.pitch) {
      float np = safe_pitch(v.source->pitch);
      if (!v.loop) v.end = elapsed_time + (v.end - elapsed_time) * v.pitch / np;
      v.pitch = np;
    }
    float vol, pan;
    voice_level(v, vol, pan);
    if (std::fabs(vol - v.sent_volume) > 0.004f || std::fabs(pan - v.sent_pan) > 0.01f || v.pitch != v.sent_pitch) {
      v.sent_volume = vol; v.sent_pan = pan; v.sent_pitch = v.pitch;
      put({OP_VOICE, float(v.id), vol, pan, v.pitch});
    }
    i++;
  }
}
}  // namespace

namespace Audio {
void play(Sound s) { put({OP_SOUND, float(int(s))}); }
void beep(float freq, float seconds) { put({OP_BEEP, freq, seconds}); }
void play(const std::string& name, float volume, float pitch) { play_clip(name, volume, pitch, nullptr, nullptr); }
void play_at(const std::string& name, Vector3 position, float volume, float pitch) { play_clip(name, volume, pitch, nullptr, &position); }
void play_music(const std::string& name, float volume, float fade) {
  int i = clip_index_of(name);
  music_volume_ = clamp01(volume);
  VoiceEntry* m = find_voice(music_voice);
  if (m && m->clip == i) return;  // 同じ BGM: 音量だけ（update_audio が送る）
  if (m) stop_voice(m->id, fade);
  if (i < 0) return;
  music_voice = start_voice(i, 1, 1, true, nullptr, nullptr, std::isfinite(fade) ? std::max(fade, 0.0f) : 0.0f, true);
}
void stop_music(float fade) {
  if (music_voice) stop_voice(music_voice, fade);
}
std::string music() {
  VoiceEntry* m = find_voice(music_voice);
  return m ? clips[m->clip].name : "";
}
float music_volume() { return music_volume_; }
void set_music_volume(float volume) { music_volume_ = clamp01(volume); }
float length(const std::string& name) {
  int i = find_clip(name);
  return i < 0 ? 0 : clips[i].dur;
}
void stop_all() {
  while (!voices.empty()) stop_voice(voices.front().id, 0);
}
}  // namespace Audio

void AudioSource::set_clip(const std::string& name) {
  clip_index_of(name);
  clip_ = name;
}
void AudioSource::play() {
  if (game_object().is_destroyed()) return;
  stop();
  int i = clip_index_of(clip_);
  if (i < 0) return;
  int id = start_voice(i, 1, pitch, loop, this, nullptr, 0);
  find_voice(id)->main = true;
  voice_ = id;
}
void AudioSource::stop() {
  if (voice_) stop_voice(voice_, 0);
  voice_ = 0;
}
bool AudioSource::is_playing() const { return find_voice(voice_) != nullptr; }
void AudioSource::play_one_shot(const std::string& name, float vol) { play_clip(name, vol, pitch, this, nullptr); }

namespace Rand {
float range(float lo, float hi) { return rng.range(lo, hi); }
int integer(int lo, int hi) { return rng.integer(lo, hi); }
bool chance(float p) { return rng.chance(p); }
void seed(int seed) { rng.reset(seed); }
}  // namespace Rand
void RandomStream::reset(int seed) {
  seed_ = seed;
  // 1, 2, 3 … のような近い種でも、はじめからばらばらになるように混ぜる（C# の RandomStream と同じ計算）
  std::uint32_t s = std::uint32_t(seed) + 0x9E3779B9u;
  s ^= s >> 16; s *= 0x85EBCA6Bu; s ^= s >> 13; s *= 0xC2B2AE35u; s ^= s >> 16;
  state_ = s ? s : 2463534242u;
}
std::uint32_t RandomStream::next() {
  state_ ^= state_ << 13; state_ ^= state_ >> 17; state_ ^= state_ << 5;
  return state_;
}
float RandomStream::range(float lo, float hi) { return lo + (hi - lo) * next01(); }
int RandomStream::integer(int lo, int hi) {
  if (hi < lo) return lo;
  std::uint32_t n = std::uint32_t(hi) - std::uint32_t(lo) + 1;
  return n ? int(std::uint32_t(lo) + next() % n) : int(next());
}
bool RandomStream::chance(float p) { return next01() < p; }

namespace Screen {
int WIDTH = 480;
int HEIGHT = 360;
}  // namespace Screen

namespace Debug {
bool show_stats() { return show_stats_; }
void set_show_stats(bool on) { show_stats_ = on; }
void log(const std::string& s) {
  std::fputs(s.c_str(), stdout);
  std::fputc('\n', stdout);
}
static void add_debug(DebugDraw d, float seconds) {
  if (debug_draws.size() >= MAX_DEBUG_DRAWS) return;
  d.left = std::isfinite(seconds) && seconds > 0 ? seconds : 0;
  debug_draws.push_back(std::move(d));
}
void draw_line(Vector3 from, Vector3 to, Color color, float seconds) { add_debug({0, from, to, "", color.rgb, 0}, seconds); }
void draw_box(Vector3 center, Vector3 size, Color color, float seconds) { add_debug({1, center, size, "", color.rgb, 0}, seconds); }
void draw_text(Vector3 position, const std::string& text, Color color, float seconds) { add_debug({2, position, {}, text, color.rgb, 0}, seconds); }
}  // namespace Debug

namespace Physics {
float gravity_scale() { return gravity_scale_; }
void set_gravity_scale(float scale) { gravity_scale_ = std::isfinite(scale) ? scale : 1; }
bool kill_z_enabled() { return kill_z_on_; }
void set_kill_z_enabled(bool enabled) { kill_z_on_ = enabled; }
float kill_z() { return kill_z_; }
void set_kill_z(float z) { kill_z_ = std::isfinite(z) ? z : 0; }
}  // namespace Physics

// ================= 物理と当たり判定 =================

namespace {
struct Body {
  GameObject* obj;
  Collider* col;
  Rigidbody* rb;
};

void each(GameObject* o, const char* what, const std::function<void(Behaviour*)>& f) {
  std::vector<Behaviour*> list;
  for (auto& c : EngineAccess::components(*o))
    if (auto b = dynamic_cast<Behaviour*>(c.get())) list.push_back(b);
  for (auto* b : list)
    if (!o->is_destroyed()) call(b, what, [&] { f(b); });
}

// 相手に向かって進んでいる分の速さを、跳ね返りに合わせて反対に向ける
// 摩擦（friction）があれば、押し返された強さ（-vn）に合わせて、面に沿った速さも落とす
void bounce(Rigidbody* rb, Vector3 n, float friction) {
  float vn = Vector3::dot(rb->velocity, n);
  if (vn < 0) {
    rb->velocity -= n * ((1 + rb->bounciness) * vn);
    if (friction > 0) {
      Vector3 vt = rb->velocity - n * Vector3::dot(rb->velocity, n);
      float lt = vt.length();
      if (lt > 1e-6f) rb->velocity -= vt * (std::min(friction * -vn, lt) / lt);
    }
  }
  if (is_3d ? n.y > 0.5f : n.y < -0.5f) EngineAccess::set_grounded(*rb, true);  // 下から押し返された
}

// 2D では z の向きにはいつも重なっているものとして、同じ計算で済ませる
constexpr float kFlat = 1e9f;

// このフレームで触れている組を覚える（同じ組は 1 回だけ）
void touch(long long key, GameObject* a, GameObject* b, bool trigger) {
  if (next_keys.insert(key).second) next_contacts.push_back({key, a, b, trigger});
}

Vector3 half(const Body& b) {
  Vector3 s = b.obj->transform().world_scale();
  auto& z = b.col->size;
  return {std::fabs(z.x * s.x) / 2, std::fabs(z.y * s.y) / 2, is_3d ? std::fabs(z.z * s.z) / 2 : kFlat};
}

Vector3 pos(const Body& b) {
  Vector3 p = b.obj->transform().world_position();
  if (!is_3d) p.z = 0;
  return p;
}

// いちばん浅い軸の向きに押し返す
bool box_box(Vector3 pa, Vector3 ha, Vector3 pb, Vector3 hb, Vector3& normal, float& depth) {
  Vector3 d = pa - pb;
  float ox = ha.x + hb.x - std::fabs(d.x), oy = ha.y + hb.y - std::fabs(d.y), oz = ha.z + hb.z - std::fabs(d.z);
  if (ox <= 0 || oy <= 0 || oz <= 0) return false;
  if (ox <= oy && ox <= oz) { normal = {d.x < 0 ? -1.0f : 1.0f, 0, 0}; depth = ox; }
  else if (oy <= oz) { normal = {0, d.y < 0 ? -1.0f : 1.0f, 0}; depth = oy; }
  else { normal = {0, 0, d.z < 0 ? -1.0f : 1.0f}; depth = oz; }
  return true;
}

bool circle_box(Vector3 pc, float r, Vector3 pb, Vector3 hb, Vector3& normal, float& depth) {
  Vector3 nearest{std::clamp(pc.x, pb.x - hb.x, pb.x + hb.x), std::clamp(pc.y, pb.y - hb.y, pb.y + hb.y),
                  std::clamp(pc.z, pb.z - hb.z, pb.z + hb.z)};
  Vector3 d = pc - nearest;
  float len = d.length();
  if (len > 1e-6f) {
    if (len >= r) return false;
    normal = d / len;
    depth = r - len;
    return true;
  }
  // 球の中心が箱の中にある: いちばん近い面から外へ
  return box_box(pc, {r, r, is_3d ? r : kFlat}, pb, hb, normal, depth);
}

// かさなっていれば true。normal は b から a へ向かう向き（長さ 1）、depth はめり込んだ深さ
bool overlap(const Body& a, const Body& b, Vector3& normal, float& depth) {
  Vector3 pa = pos(a), pb = pos(b);
  Vector3 ha = half(a), hb = half(b);
  bool ca = a.col->kind == ColliderKind::Circle, cb = b.col->kind == ColliderKind::Circle;
  if (!ca && !cb) return box_box(pa, ha, pb, hb, normal, depth);
  if (ca && cb) {
    float ra = ha.x, rb = hb.x;
    Vector3 d = pa - pb;
    float len = d.length();
    if (len >= ra + rb) return false;
    normal = len > 1e-6f ? d / len : is_3d ? Vector3::up() : Vector3{0, -1, 0};
    depth = ra + rb - len;
    return true;
  }
  // 箱と球: 球の側から見た向きにそろえて計算し、必要なら向きを反対にする
  Vector3 n;
  if (ca) {
    if (!circle_box(pa, ha.x, pb, hb, n, depth)) return false;
    normal = n;
  } else {
    if (!circle_box(pb, hb.x, pa, ha, n, depth)) return false;
    normal = -n;
  }
  return true;
}

bool filled(const Tilemap& m, int x, int y) { return m.get_tile(x, y) >= 0; }

// タイル 1 マスとのかさなり。隣もタイルの面（つなぎ目）からは押し返さないので、並んだタイルの上を引っかからずに進める。
// any_face なら面を選ばない（トリガー用）
bool tile_overlap(const Tilemap& m, int x, int y, Vector3 p, Vector3 h, bool circle, Vector3 c, Vector3 hc, bool any_face,
                  Vector3& normal, float& depth) {
  normal = {};
  depth = 0;
  if (circle) {
    if (!circle_box(p, h.x, c, hc, normal, depth)) return false;
    if (any_face) return true;
    int nx = 0, ny = 0;
    if (std::fabs(normal.x) >= std::fabs(normal.y)) nx = normal.x < 0 ? -1 : 1;
    else ny = normal.y < 0 ? -1 : 1;
    return !filled(m, x + nx, y + ny);
  }
  Vector3 d = p - c;
  float ox = h.x + hc.x - std::fabs(d.x), oy = h.y + hc.y - std::fabs(d.y);
  if (ox <= 0 || oy <= 0) return false;
  int sx = d.x < 0 ? -1 : 1, sy = d.y < 0 ? -1 : 1;
  bool can_x = any_face || !filled(m, x + sx, y), can_y = any_face || !filled(m, x, y + sy);
  if (!can_x && !can_y) return false;
  if (can_x && (!can_y || ox <= oy)) { normal = {float(sx), 0, 0}; depth = ox; }
  else { normal = {0, float(sy), 0}; depth = oy; }
  return true;
}

// solid のタイルマップと、Rigidbody のある当たり判定（2D だけ）
void collide_tilemaps(const std::vector<Body>& bodies) {
  if (is_3d) return;
  for (auto* mo : objects) {
    if (!mo->active_in_hierarchy() || mo->is_destroyed()) continue;
    auto* tm = mo->get_component<Tilemap>();
    if (!tm || !tm->solid || tm->columns() == 0 || tm->rows() == 0) continue;
    CellBox cb = cells(*tm);
    if (cb.w <= 0 || cb.h <= 0) continue;
    Vector3 hc{cb.w / 2, cb.h / 2, kFlat};
    auto& tiles = EngineAccess::tiles(*tm);
    int cols = tm->columns(), rows = tm->rows();
    for (const Body& b : bodies) {
      if (!b.rb || b.obj == mo || b.obj->is_destroyed() || !b.obj->active_in_hierarchy() || mo->is_destroyed() || !mo->active_in_hierarchy()) continue;
      unsigned char res = response_table[EngineAccess::layer(*b.col) * MAX_LAYERS + EngineAccess::layer(*tm)];
      if (res == 2) continue;
      bool trigger = b.col->is_trigger || res == 1, circle = b.col->kind == ColliderKind::Circle, touched = false;
      Vector3 first;
      Vector3 h = half(b), p0 = pos(b);
      int x0 = std::max(0, int(std::floor((p0.x - h.x - cb.l) / cb.w))), x1 = std::min(cols - 1, int(std::floor((p0.x + h.x - cb.l) / cb.w)));
      int y0 = std::max(0, int(std::floor((p0.y - h.y - cb.t) / cb.h))), y1 = std::min(rows - 1, int(std::floor((p0.y + h.y - cb.t) / cb.h)));
      for (int y = y0; y <= y1 && !(trigger && touched); y++) {
        for (int x = x0; x <= x1; x++) {
          if (tiles[size_t(y) * cols + x] < 0) continue;
          Vector3 c{cb.l + (x + 0.5f) * cb.w, cb.t + (y + 0.5f) * cb.h, 0};
          Vector3 n;
          float depth = 0;
          if (!tile_overlap(*tm, x, y, pos(b), h, circle, c, hc, trigger, n, depth)) continue;
          if (!touched) { touched = true; first = n; }
          if (trigger) break;
          b.obj->transform().set_world_position(b.obj->transform().world_position() + n * depth);
          bounce(b.rb, n, b.col->friction);
        }
      }
      if (!touched) continue;
      long long key = (long long)std::min(b.obj->id(), mo->id()) << 32 | unsigned(std::max(b.obj->id(), mo->id()));
      touch(key, b.obj, mo, trigger);
      if (contact_keys.count(key)) continue;
      GameObject* other = b.obj;
      if (trigger) {
        each(other, "on_trigger", [&](Behaviour* s) { s->on_trigger(mo); });
        each(mo, "on_trigger", [&](Behaviour* s) { s->on_trigger(other); });
      } else {
        each(other, "on_collision", [&](Behaviour* s) { s->on_collision(Collision{mo, first}); });
        each(mo, "on_collision", [&](Behaviour* s) { s->on_collision(Collision{other, -first}); });
      }
    }
  }
}

// タイルマップのマス目に沿って線を進め、最初に入るタイルを探す。始点が入っているマスには当たらない
bool ray_tiles(Tilemap& m, Vector3 o, Vector3 d, float max_distance, float& t, Vector3& normal) {
  t = 0;
  normal = {};
  int cols = m.columns(), rows = m.rows();
  if (cols == 0 || rows == 0) return false;
  CellBox cb = cells(m);
  if (cb.w <= 0 || cb.h <= 0) return false;
  float tmin = 0, tmax = max_distance;
  int axis = -1;
  for (int i = 0; i < 2; i++) {
    float oi = i == 0 ? o.x : o.y, di = i == 0 ? d.x : d.y;
    float lo = i == 0 ? cb.l : cb.t, hi = lo + (i == 0 ? cb.w * cols : cb.h * rows);
    if (std::fabs(di) < 1e-9f) {
      if (oi < lo || oi > hi) return false;
      continue;
    }
    float t1 = (lo - oi) / di, t2 = (hi - oi) / di;
    if (t1 > t2) std::swap(t1, t2);
    if (t1 > tmin) { tmin = t1; axis = i; }
    tmax = std::min(tmax, t2);
  }
  if (tmin > tmax) return false;
  int cx = std::clamp(int(std::floor((o.x + d.x * tmin - cb.l) / cb.w)), 0, cols - 1);
  int cy = std::clamp(int(std::floor((o.y + d.y * tmin - cb.t) / cb.h)), 0, rows - 1);
  int step_x = d.x > 0 ? 1 : d.x < 0 ? -1 : 0, step_y = d.y > 0 ? 1 : d.y < 0 ? -1 : 0;
  const float inf = INFINITY;
  float next_x = step_x == 0 ? inf : (cb.l + (cx + (step_x > 0 ? 1 : 0)) * cb.w - o.x) / d.x;
  float next_y = step_y == 0 ? inf : (cb.t + (cy + (step_y > 0 ? 1 : 0)) * cb.h - o.y) / d.y;
  float delta_x = step_x == 0 ? inf : cb.w / std::fabs(d.x), delta_y = step_y == 0 ? inf : cb.h / std::fabs(d.y);
  float cur = tmin;
  bool start = tmin <= 0;  // 始点がマップの中: 最初のマスは飛ばす
  auto& tiles = EngineAccess::tiles(m);
  for (int guard = cols + rows + 2; guard > 0; guard--) {
    if (!start && tiles[size_t(cy) * cols + cx] >= 0) {
      t = cur;
      normal = axis == 0 ? Vector3{float(-step_x), 0, 0} : axis == 1 ? Vector3{0, float(-step_y), 0} : -d;
      return true;
    }
    start = false;
    if (next_x < next_y) { cur = next_x; cx += step_x; next_x += delta_x; axis = 0; }
    else { cur = next_y; cy += step_y; next_y += delta_y; axis = 1; }
    if (cur > tmax || cx < 0 || cy < 0 || cx >= cols || cy >= rows) return false;
  }
  return false;
}

void physics(float dt) {
  for (auto* o : objects) {
    if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
    auto* rb = o->get_component<Rigidbody>();
    if (!rb) continue;
    EngineAccess::set_grounded(*rb, false);
    rb->velocity.y += (is_3d ? -rb->gravity : rb->gravity) * gravity_scale_ * dt;  // 2D は画面の下（+y）、3D は下（-y）
    if (rb->drag > 0) rb->velocity *= std::max(0.0f, 1 - rb->drag * dt);
    o->transform().set_world_position(o->transform().world_position() + rb->velocity * dt);
  }

  std::vector<Body> bodies;
  for (auto* o : objects) {
    if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
    if (auto* col = o->get_component<Collider>()) bodies.push_back({o, col, o->get_component<Rigidbody>()});
  }

  next_contacts.clear(); next_keys.clear();
  for (size_t i = 0; i < bodies.size(); i++) {
    for (size_t j = i + 1; j < bodies.size(); j++) {
      Body a = bodies[i], b = bodies[j];
      if (a.obj->is_destroyed() || b.obj->is_destroyed() || !a.obj->active_in_hierarchy() || !b.obj->active_in_hierarchy()) continue;
      unsigned char res = response(a.col, b.col);
      if (res == 2) continue;  // 無視するレイヤーの組
      Vector3 normal;
      float depth = 0;
      if (!overlap(a, b, normal, depth)) continue;
      long long key = (long long)std::min(a.obj->id(), b.obj->id()) << 32 | unsigned(std::max(a.obj->id(), b.obj->id()));
      bool trigger = a.col->is_trigger || b.col->is_trigger || res == 1;
      touch(key, a.obj, b.obj, trigger);
      bool is_new = !contact_keys.count(key);
      if (trigger) {
        if (!is_new) continue;
        each(a.obj, "on_trigger", [&](Behaviour* s) { s->on_trigger(b.obj); });
        each(b.obj, "on_trigger", [&](Behaviour* s) { s->on_trigger(a.obj); });
        continue;
      }
      if (a.rb || b.rb) {
        float share_a = !a.rb ? 0 : !b.rb ? 1 : 0.5f;
        if (a.rb) a.obj->transform().set_world_position(a.obj->transform().world_position() + normal * (depth * share_a));
        if (b.rb) b.obj->transform().set_world_position(b.obj->transform().world_position() - normal * (depth * (1 - share_a)));
        float friction = std::max(a.col->friction, b.col->friction);
        if (a.rb) bounce(a.rb, normal, friction);
        if (b.rb) bounce(b.rb, -normal, friction);
      }
      if (!is_new) continue;
      each(a.obj, "on_collision", [&](Behaviour* s) { s->on_collision(Collision{b.obj, normal}); });
      each(b.obj, "on_collision", [&](Behaviour* s) { s->on_collision(Collision{a.obj, -normal}); });
    }
  }
  collide_tilemaps(bodies);
  // 前のフレームで触れていて、このフレームでは触れていない組（相手が消えた・無効になったときも）
  for (const Contact& c : contacts) {
    if (next_keys.count(c.key)) continue;
    const char* what = c.trigger ? "on_trigger_exit" : "on_collision_exit";
    if (!c.a->is_destroyed() && c.a->active_in_hierarchy())
      each(c.a, what, [&](Behaviour* s) { if (c.trigger) s->on_trigger_exit(c.b); else s->on_collision_exit(c.b); });
    if (!c.b->is_destroyed() && c.b->active_in_hierarchy())
      each(c.b, what, [&](Behaviour* s) { if (c.trigger) s->on_trigger_exit(c.a); else s->on_collision_exit(c.a); });
  }
  std::swap(contacts, next_contacts);
  std::swap(contact_keys, next_keys);
  // Kill Z: Rigidbody のあるものが下に落ちすぎたら消す
  if (kill_z_on_)
    for (auto* o : objects) {
      if (o->is_destroyed() || !o->active_in_hierarchy() || !o->get_component<Rigidbody>()) continue;
      float y = o->transform().world_position().y;
      if (is_3d ? y < kill_z_ : y > kill_z_) destroy(o);
    }
}

// ================= レイキャスト =================

// 箱（軸にそろった）に入る所。始点が中にあれば当たらない
bool ray_box(Vector3 o, Vector3 d, Vector3 p, Vector3 h, float& t, Vector3& normal) {
  float oa[3] = {o.x, o.y, o.z}, da[3] = {d.x, d.y, d.z}, pa[3] = {p.x, p.y, p.z}, ha[3] = {h.x, h.y, h.z};
  float near_t = -INFINITY, far_t = INFINITY, sign = 0;
  int axis = -1;
  for (int i = 0; i < 3; i++) {
    float lo = pa[i] - ha[i], hi = pa[i] + ha[i];
    if (std::fabs(da[i]) < 1e-9f) {
      if (oa[i] < lo || oa[i] > hi) return false;
      continue;
    }
    float t1 = (lo - oa[i]) / da[i], t2 = (hi - oa[i]) / da[i];
    if (t1 > t2) std::swap(t1, t2);
    if (t1 > near_t) { near_t = t1; axis = i; sign = da[i] > 0 ? -1.0f : 1.0f; }
    far_t = std::min(far_t, t2);
    if (near_t > far_t) return false;
  }
  if (axis < 0 || near_t < 0) return false;
  t = near_t;
  normal = axis == 0 ? Vector3{sign, 0, 0} : axis == 1 ? Vector3{0, sign, 0} : Vector3{0, 0, sign};
  return true;
}

// 球（2D では円）に入る所。始点が中にあれば当たらない
bool ray_sphere(Vector3 o, Vector3 d, Vector3 c, float r, float& t, Vector3& normal) {
  Vector3 m = o - c;
  float b = Vector3::dot(m, d), cc = Vector3::dot(m, m) - r * r;
  if (cc < 0 || b > 0) return false;
  float disc = b * b - cc;
  if (disc < 0) return false;
  t = std::max(-b - std::sqrt(disc), 0.0f);
  normal = r > 1e-6f ? (o + d * t - c) / r : -d;
  return true;
}
}  // namespace

namespace Physics {
bool raycast(Vector3 origin, Vector3 direction, float max_distance, RaycastHit& hit, const std::vector<std::string>& layers) {
  hit = RaycastHit{};
  if (!is_3d) { origin.z = 0; direction.z = 0; }
  float len = direction.length();
  if (len < 1e-6f || !(max_distance > 0)) return false;
  Vector3 dir = direction / len;
  std::uint64_t mask = ~std::uint64_t(0);
  if (!layers.empty()) {
    mask = 0;
    for (auto& l : layers) mask |= std::uint64_t(1) << layer_index(l);
  }
  float best = max_distance;
  bool found = false;
  for (auto* list : {&objects, &added})
    for (auto* o : *list) {
      if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
      auto* col = o->get_component<Collider>();
      if (!col || col->is_trigger || !(mask >> EngineAccess::layer(*col) & 1)) continue;
      Body body{o, col, nullptr};
      Vector3 p = pos(body), h = half(body), n;
      float t = 0;
      if (!(col->kind == ColliderKind::Circle ? ray_sphere(origin, dir, p, h.x, t, n) : ray_box(origin, dir, p, h, t, n))) continue;
      if (t > best) continue;
      best = t;
      found = true;
      hit = RaycastHit{o, origin + dir * t, n, t};
    }
  if (!is_3d)
    for (auto* list : {&objects, &added})
      for (auto* o : *list) {
        if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
        auto* tm = o->get_component<Tilemap>();
        if (!tm || !tm->solid || !(mask >> EngineAccess::layer(*tm) & 1)) continue;
        float t = 0;
        Vector3 n;
        if (!ray_tiles(*tm, origin, dir, best, t, n) || t > best) continue;
        best = t;
        found = true;
        hit = RaycastHit{o, origin + dir * t, n, t};
      }
  return found;
}
bool linecast(Vector3 start, Vector3 end, RaycastHit& hit, const std::vector<std::string>& layers) {
  return raycast(start, end - start, (end - start).length(), hit, layers);
}
}  // namespace Physics

namespace {
// ================= 描画 =================

// 3D: カメラ（いちばん上の有効なもの。なければ決まった位置）→ 光 → 形。そのあとの 2D の命令は画面に重ねてかく
void render_3d() {
  Camera* cam = Camera::current();
  Pose v = draw_pose();
  put({OP_VIEW, float(background.rgb), v.pos.x, v.pos.y, v.pos.z, v.rot.x, v.rot.y, v.rot.z, v.fov, cam ? cam->near : 0.1f,
       cam ? cam->far : 1000, v.ortho});
  for (auto* o : objects) {
    if (!o->active_in_hierarchy()) continue;
    for (auto& c : EngineAccess::components(*o)) {
      auto* l = dynamic_cast<Light*>(c.get());
      auto* m = dynamic_cast<Mesh*>(c.get());
      if (!l && !m) continue;
      Vector3 p, e, k;
      EngineAccess::world(o->transform(), p, e, k);
      if (l) put({OP_LIGHT, e.x, e.y, e.z, float(l->color.rgb), l->intensity});
      else put({OP_MESH, float(int(m->kind)), p.x, p.y, p.z, e.x, e.y, e.z, k.x, k.y, k.z, float(m->color.rgb)});
    }
  }
}

// 3D のワールドの点 → ゲーム画面の位置（カメラの後ろなら false）。render3d.js の camera / toScreen と同じ計算
bool to_screen(Vector3 p, Vector2& out) {
  Pose pose = draw_pose();
  Vector3 d = rot3::inverse(pose.rot, p - pose.pos);
  Camera* cam = Camera::current();
  float near = cam ? cam->near : 0.1f;
  if (d.z <= std::max(1e-4f, near)) return false;
  float aspect = Screen::WIDTH / float(Screen::HEIGHT);
  if (pose.ortho > 0) {
    out = {(d.x / (pose.ortho * aspect) + 1) / 2 * Screen::WIDTH, (1 - d.y / pose.ortho) / 2 * Screen::HEIGHT};
    return true;
  }
  float t = 1 / std::tan(std::clamp(pose.fov, 1.0f, 179.0f) * 3.14159265358979f / 360);
  out = {(d.x * t / aspect / d.z + 1) / 2 * Screen::WIDTH, (1 - d.y * t / d.z) / 2 * Screen::HEIGHT};
  return true;
}
void debug_segment(Vector3 a, Vector3 b, std::uint32_t color, float left, float top) {
  if (is_3d) put({float(OP_LINE3), a.x, a.y, a.z, b.x, b.y, b.z, float(color)});
  else put({float(OP_LINE), a.x - left, a.y - top, b.x - left, b.y - top, float(color)});
}
// デバッグ描画の命令（2D はカメラの左上 left, top を引いた画面の位置。3D は線は LINE3、文字は画面に写した位置）
void render_debug(float left, float top) {
  for (auto& d : debug_draws) {
    if (d.kind == 2) {
      Vector2 sp;
      if (!is_3d) put_text(d.text, d.a.x - left, d.a.y - top, 14, Color(d.color), 1);
      else if (to_screen(d.a, sp)) put_text(d.text, sp.x, sp.y, 14, Color(d.color), 1);
      continue;
    }
    if (d.kind == 0) { debug_segment(d.a, d.b, d.color, left, top); continue; }
    Vector3 h = d.b * 0.5f;
    if (!is_3d) {
      float x0 = d.a.x - h.x, x1 = d.a.x + h.x, y0 = d.a.y - h.y, y1 = d.a.y + h.y;
      debug_segment({x0, y0, 0}, {x1, y0, 0}, d.color, left, top);
      debug_segment({x1, y0, 0}, {x1, y1, 0}, d.color, left, top);
      debug_segment({x1, y1, 0}, {x0, y1, 0}, d.color, left, top);
      debug_segment({x0, y1, 0}, {x0, y0, 0}, d.color, left, top);
      continue;
    }
    // 3D の箱: 8 つの角を結ぶ 12 本
    auto corner = [&](int i) {
      return Vector3{d.a.x + ((i & 1) ? h.x : -h.x), d.a.y + ((i & 2) ? h.y : -h.y), d.a.z + ((i & 4) ? h.z : -h.z)};
    };
    for (int i = 0; i < 8; i++)
      for (int bit = 1; bit < 8; bit <<= 1)
        if (!(i & bit)) debug_segment(corner(i), corner(i | bit), d.color, left, top);
  }
  float dt = delta;
  for (auto& d : debug_draws) d.left -= dt;
  debug_draws.erase(std::remove_if(debug_draws.begin(), debug_draws.end(), [](const DebugDraw& d) { return d.left <= 0; }), debug_draws.end());
}

void draw_tilemap(Tilemap& m, int img, float left, float top) {
  CellBox cb = cells(m);
  int tw = int(m.tile_size.x), th = int(m.tile_size.y);
  if (cb.w <= 0 || cb.h <= 0 || tw <= 0 || th <= 0) return;
  int per_row = images[img].w / tw, count = per_row * (images[img].h / th);
  if (count <= 0) return;
  int cols = m.columns(), rows = m.rows();
  int x0 = std::max(0, int(std::floor((left - cb.l) / cb.w))), x1 = std::min(cols - 1, int(std::floor((left + Screen::WIDTH - cb.l) / cb.w)));
  int y0 = std::max(0, int(std::floor((top - cb.t) / cb.h))), y1 = std::min(rows - 1, int(std::floor((top + Screen::HEIGHT - cb.t) / cb.h)));
  auto& tiles = EngineAccess::tiles(m);
  for (int y = y0; y <= y1; y++)
    for (int x = x0; x <= x1; x++) {
      int v = tiles[size_t(y) * cols + x];
      if (v < 0 || v >= count) continue;
      // 4: マスの端をピクセルにそろえる（タイルのあいだにすき間が見えないように）
      put({float(OP_IMAGE), float(img), cb.l + (x + 0.5f) * cb.w - left, cb.t + (y + 0.5f) * cb.h - top, cb.w, cb.h, 0,
           float(WHITE.rgb), 4, float(v % per_row * tw), float(v / per_row * th), float(tw), float(th)});
    }
}

void render() {
  float left = 0, top = 0;  // 2D のカメラが映す範囲の左上（ワールドの座標）
  if (is_3d) render_3d();
  else {
    put({OP_CLEAR, float(background.rgb)});
    if (Camera::current() || blending || shake_left > 0) {
      Pose v = draw_pose();
      left = v.pos.x - Screen::WIDTH / 2.0f;
      top = v.pos.y - Screen::HEIGHT / 2.0f;
      put({OP_CAM2D, left, top});
    }
  }
  struct Item { int order, seq; Component* c; };
  std::vector<Item> items;
  int seq = 0;
  for (auto* o : objects) {
    if (!o->active_in_hierarchy()) continue;
    for (auto& c : EngineAccess::components(*o)) {
      if (auto* s = dynamic_cast<Shape*>(c.get())) items.push_back({s->order, seq++, s});
      else if (auto* l = dynamic_cast<Label*>(c.get())) items.push_back({l->order, seq++, l});
      else if (auto* sp = dynamic_cast<Sprite*>(c.get())) items.push_back({sp->order, seq++, sp});
      else if (auto* tm = dynamic_cast<Tilemap*>(c.get()); tm && !is_3d) items.push_back({tm->order, seq++, tm});
      else if (auto* br = dynamic_cast<Bar*>(c.get())) items.push_back({br->order, seq++, br});
    }
  }
  std::sort(items.begin(), items.end(), [](const Item& x, const Item& y) {
    return x.order != y.order ? x.order < y.order : x.seq < y.seq;
  });
  for (auto& it : items) {
    Vector3 wp, we, ws;
    EngineAccess::world(it.c->transform(), wp, we, ws);
    // 2D のカメラが動いていれば、画面に固定するもの（screen）以外はずらしてかく
    if (auto* s = dynamic_cast<Shape*>(it.c)) {
      float dx = s->screen ? 0 : left, dy = s->screen ? 0 : top;
      put({float(s->kind == ShapeKind::Circle ? OP_ELLIPSE : OP_RECT), wp.x - dx, wp.y - dy, stretch_w(s->transform(), s->size.x) * ws.x,
           stretch_h(s->transform(), s->size.y) * ws.y, we.z, float(s->color.rgb)});
    } else if (auto* l = dynamic_cast<Label*>(it.c)) {
      float dx = l->screen ? 0 : left, dy = l->screen ? 0 : top;
      put_text(l->text, wp.x - dx, wp.y - dy, l->size, l->color, int(l->align));
    } else if (auto* sp = dynamic_cast<Sprite*>(it.c)) {
      int img = find_image(sp->image());
      if (img < 0) continue;
      float dx = sp->screen ? 0 : left, dy = sp->screen ? 0 : top;
      put({float(OP_IMAGE), float(img), wp.x - dx, wp.y - dy, stretch_w(sp->transform(), sp->size.x) * ws.x, stretch_h(sp->transform(), sp->size.y) * ws.y,
           we.z, float(sp->color.rgb), float((sp->flip_x ? 1 : 0) | (sp->flip_y ? 2 : 0)), sp->region.x, sp->region.y,
           sp->region.width, sp->region.height});
    } else if (auto* tm = dynamic_cast<Tilemap*>(it.c)) {
      int img = find_image(tm->image());
      if (img >= 0) draw_tilemap(*tm, img, left, top);
    } else if (auto* br = dynamic_cast<Bar*>(it.c)) {
      float dx = br->screen ? 0 : left, dy = br->screen ? 0 : top;
      float w = stretch_w(br->transform(), br->size.x) * ws.x, h = stretch_h(br->transform(), br->size.y) * ws.y;
      float v = std::isfinite(br->value) ? std::clamp(br->value, 0.0f, 1.0f) : 0;
      put({float(OP_RECT), wp.x - dx, wp.y - dy, w, h, we.z, float(br->back_color.rgb)});
      if (v > 0) {
        // 伸びる向きに合わせて、中の四角の大きさと真ん中（回転の前の、バーから見た位置）を決める
        BarDirection d = br->direction;
        bool horiz = d == BarDirection::LeftToRight || d == BarDirection::RightToLeft;
        float fw = horiz ? w * v : w, fh = horiz ? h : h * v;
        float ox = d == BarDirection::LeftToRight ? (fw - w) / 2 : d == BarDirection::RightToLeft ? (w - fw) / 2 : 0;
        float oy = d == BarDirection::TopToBottom ? (fh - h) / 2 : d == BarDirection::BottomToTop ? (h - fh) / 2 : 0;
        float ra = we.z * 3.14159265358979f / 180;
        put({float(OP_RECT), wp.x - dx + ox * std::cos(ra) - oy * std::sin(ra), wp.y - dy + ox * std::sin(ra) + oy * std::cos(ra), fw, fh,
             we.z, float(br->fill_color.rgb)});
      }
    }
  }
  render_debug(left, top);
}

// ---- UI のボタン ----
// マウスがボタン o の形（Shape か Sprite）の中にあれば true と、その order
bool button_hit(GameObject* o, float left, float top, int& order) {
  float w, h;
  bool screen, circle = false;
  if (auto* s = o->get_component<Shape>()) { w = s->size.x; h = s->size.y; order = s->order; screen = s->screen; circle = s->kind == ShapeKind::Circle; }
  else if (auto* sp = o->get_component<Sprite>()) { w = sp->size.x; h = sp->size.y; order = sp->order; screen = sp->screen; }
  else return false;
  w = stretch_w(o->transform(), w); h = stretch_h(o->transform(), h);
  Vector3 wp, we, ws;
  EngineAccess::world(o->transform(), wp, we, ws);
  float px = mouse.x + (screen || is_3d ? 0 : left), py = mouse.y + (screen || is_3d ? 0 : top);
  // 2D の回転（z）だけを戻して、形から見た位置にする
  float a = -we.z * 3.14159265358979f / 180, dx = px - wp.x, dy = py - wp.y;
  float lx = dx * std::cos(a) - dy * std::sin(a), ly = dx * std::sin(a) + dy * std::cos(a);
  float hw = std::fabs(w * ws.x) / 2, hh = std::fabs(h * ws.y) / 2;
  if (hw <= 0 || hh <= 0) return false;
  return circle ? (lx * lx) / (hw * hw) + (ly * ly) / (hh * hh) <= 1 : std::fabs(lx) <= hw && std::fabs(ly) <= hh;
}

// マウスの下のいちばん手前のボタンを探して、乗った・押した・離したを調べる。押して、同じボタンの上で離したら on_click
void update_buttons(bool mouse_down) {
  bool pressed_now = (mouse_flags & 2) != 0 || (mouse_down && !mouse_was_down);
  bool released = (mouse_was_down || pressed_now) && !mouse_down;  // 1 フレームの中で押して離したときも
  mouse_was_down = mouse_down;
  float left = 0, top = 0;
  if (!is_3d && (Camera::current() || blending)) {
    Pose v = view_pose();
    left = v.pos.x - Screen::WIDTH / 2.0f;
    top = v.pos.y - Screen::HEIGHT / 2.0f;
  }
  Button* hover = nullptr;
  int best = -2147483647 - 1;
  for (auto* o : objects) {
    if (o->is_destroyed() || !o->active_in_hierarchy()) continue;
    auto* b = o->get_component<Button>();
    if (!b) continue;
    int order;
    if (button_hit(o, left, top, order) && order >= best) { best = order; hover = b; }
  }
  if (pressed_button) {
    GameObject& g = pressed_button->game_object();
    if (g.is_destroyed() || !g.active_in_hierarchy() || !pressed_button->interactable) pressed_button = nullptr;
  }
  if (pressed_now && hover) {
    ui_capture = true;
    if (hover->interactable) pressed_button = hover;
  }
  Button* clicked = nullptr;
  if (released) {
    if (pressed_button && pressed_button == hover) clicked = pressed_button;
    pressed_button = nullptr;
  }
  mouse_over_ui_ = hover || ui_capture;
  if (ui_capture) mouse_flags = 0;  // ボタンで押し始めたら、離すまでゲームにはマウスを渡さない
  if (released || !mouse_down) ui_capture = false;
  for (auto* o : objects) {
    if (o->is_destroyed()) continue;
    auto* b = o->get_component<Button>();
    if (!b) continue;
    bool hv = b == hover, pr = b == pressed_button && b == hover;
    EngineAccess::button_state(*b, hv, pr, b == clicked);
    Color col = !b->interactable ? b->disabled_color : pr ? b->pressed_color
              : hv && (!pressed_button || pressed_button == b) ? b->hover_color : b->normal_color;
    if (auto* s = o->get_component<Shape>()) s->color = col;
    else if (auto* sp = o->get_component<Sprite>()) sp->color = col;
  }
  if (clicked) each(&clicked->game_object(), "on_click", [&](Behaviour* s) { s->on_click(); });
}

int step(float dt, std::uint32_t down, std::uint32_t pressed, float mx, float my, int mflags, float lx, float ly) {
  reset_buffer();
  keys_down = down; keys_pressed = pressed; mouse = {mx, my}; mouse_flags = mflags; stick = {lx, ly};
  // 入力アクション: 値と「押しはじめ / 離した」を決める（1 フレームの間に押して離したときも押しはじめにする）
  for (auto& a : actions) {
    float keys = float((keys_down & a.keys) != 0) - float((keys_down & a.neg) != 0);
    float st = a.stick == 1 ? stick.x : a.stick == 2 ? stick.y : 0;
    a.value = keys != 0 ? keys : st;
    a.was = a.held;
    a.held = a.value != 0;
    a.pressed = !a.was && (a.held || (keys_pressed & (a.keys | a.neg)) != 0);
  }
  delta = dt;
  double t0 = now_ms(), t_phys = 0;
  objects.insert(objects.end(), added.begin(), added.end());
  added.clear();
  // start は、そのオブジェクトの最初の update の前に 1 回
  while (!pending_start.empty()) {
    auto list = pending_start;
    pending_start.clear();
    for (auto* b : list)
      if (!b->game_object().is_destroyed()) call(b, "start", [&] { b->start(); });
  }
  update_buttons((mflags & 1) != 0);
  for (auto* o : std::vector<GameObject*>(objects)) {
    if (!o->active_in_hierarchy() || o->is_destroyed()) continue;
    std::vector<Behaviour*> list;
    for (auto& c : EngineAccess::components(*o))
      if (auto b = dynamic_cast<Behaviour*>(c.get())) list.push_back(b);
    for (auto* b : list)
      if (!o->is_destroyed()) call(b, "update", [&] { b->update(); });
  }
  run_timers(dt);
  run_tweens(dt);
  double p0 = now_ms();
  physics(dt);
  t_phys = now_ms() - p0;
  move_cameras(dt);
  advance_flipbooks(dt);
  where_now.clear();
  prune();
  if (pending_scene >= 0) {
    int next = pending_scene;
    pending_scene = -1;
    if (!enter(next)) fail(error);
    where_now.clear();
  }
  elapsed_time += dt;
  frames++;
  update_audio();
  // かかった時間（Stat 表示）: 物理（当たったときの関数も）と、それ以外（スクリプトなど）
  physics_ms = t_phys;
  script_ms = std::max(0.0, now_ms() - t0 - t_phys);
  render();
  int alive_count = 0;
  for (auto* o : objects) if (!o->is_destroyed()) alive_count++;
  put({float(OP_STATS), show_stats_ ? 1.0f : 0.0f, float(alive_count), float(script_ms), float(physics_ms)});
  return ncmds;
}

// ================= 再生中のヒエラルキーとインスペクター =================

void write_object(std::string& s, GameObject* o) {
  auto& t = o->transform();
  s += "O\t" + std::to_string(o->id()) + "\t" + escape(o->name) + "\t" + escape(o->tag) + "\t" + (o->active ? "1" : "0") +
       "\t" + fmt(t.position.x) + "\t" + fmt(t.position.y) + "\t" + fmt(t.rotation) + "\t" + fmt(t.scale.x) + "\t" +
       fmt(t.scale.y) + "\t" + fmt(t.position.z) + "\t" + fmt(EngineAccess::rx(t)) + "\t" + fmt(EngineAccess::ry(t)) + "\t" +
       fmt(t.scale.z) + "\t" + std::to_string(t.parent() ? t.parent()->game_object().id() : 0) + "\n";
  if (t.anchor != Anchor::TopLeft || t.stretch != Stretch::None)
    s += "AN\t" + std::to_string(int(t.anchor)) + "\t" + std::to_string(int(t.stretch)) + "\n";
  for (auto& c : EngineAccess::components(*o)) {
    if (auto* sh = dynamic_cast<Shape*>(c.get()))
      s += "S\t" + std::to_string(int(sh->kind)) + "\t" + fmt(sh->size.x) + "\t" + fmt(sh->size.y) + "\t" +
           std::to_string(sh->color.rgb) + "\t" + std::to_string(sh->order) + "\t" + (sh->screen ? "1" : "0") + "\n";
    else if (auto* bn = dynamic_cast<Button*>(c.get()))
      s += "BN\t" + std::string(bn->interactable ? "1" : "0") + "\t" + std::to_string(bn->normal_color.rgb) + "\t" + std::to_string(bn->hover_color.rgb) +
           "\t" + std::to_string(bn->pressed_color.rgb) + "\t" + std::to_string(bn->disabled_color.rgb) + "\n";
    else if (auto* br = dynamic_cast<Bar*>(c.get()))
      s += "BR\t" + fmt(std::isfinite(br->value) ? std::clamp(br->value, 0.0f, 1.0f) : 0) + "\t" + fmt(br->size.x) + "\t" + fmt(br->size.y) + "\t" +
           std::to_string(br->fill_color.rgb) + "\t" + std::to_string(br->back_color.rgb) + "\t" + std::to_string(int(br->direction)) + "\t" +
           std::to_string(br->order) + "\t" + (br->screen ? "1" : "0") + "\n";
    else if (dynamic_cast<PlayerStart*>(c.get())) s += "PS\n";
    else if (auto* au = dynamic_cast<AudioSource*>(c.get()))
      s += "AU\t" + escape(au->clip()) + "\t" + fmt(au->volume) + "\t" + fmt(au->pitch) + "\t" + (au->loop ? "1" : "0") + "\t" +
           (au->play_on_start ? "1" : "0") + "\t" + (au->spatial ? "1" : "0") + "\t" + fmt(au->min_distance) + "\t" + fmt(au->max_distance) +
           "\t" + (au->is_playing() ? "1" : "0") + "\n";
    else if (auto* l = dynamic_cast<Label*>(c.get()))
      s += "L\t" + fmt(l->size) + "\t" + std::to_string(l->color.rgb) + "\t" + std::to_string(l->order) + "\t" +
           std::to_string(int(l->align)) + "\t" + escape(l->text) + "\t" + (l->screen ? "1" : "0") + "\n";
    else if (auto* sp = dynamic_cast<Sprite*>(c.get()))
      s += "I\t" + escape(sp->image()) + "\t" + fmt(sp->size.x) + "\t" + fmt(sp->size.y) + "\t" + std::to_string(sp->color.rgb) + "\t" +
           std::to_string(sp->order) + "\t" + (sp->flip_x ? "1" : "0") + "\t" + (sp->flip_y ? "1" : "0") + "\t" + fmt(sp->region.x) +
           "\t" + fmt(sp->region.y) + "\t" + fmt(sp->region.width) + "\t" + fmt(sp->region.height) + "\t" + (sp->screen ? "1" : "0") + "\n";
    else if (auto* tm = dynamic_cast<Tilemap*>(c.get()))
      s += "U\t" + escape(tm->image()) + "\t" + fmt(tm->tile_size.x) + "\t" + fmt(tm->tile_size.y) + "\t" + std::to_string(tm->columns()) +
           "\t" + std::to_string(tm->rows()) + "\t" + std::to_string(tm->order) + "\t" + (tm->solid ? "1" : "0") + "\t" +
           std::to_string(EngineAccess::layer(*tm)) + "\t" + format_tiles(EngineAccess::tiles(*tm)) + "\n";
    else if (auto* fb = dynamic_cast<Flipbook*>(c.get()))
      s += "J\t" + escape(fb->current()) + "\t" + fmt(fb->speed) + "\t" + (fb->auto_play ? "1" : "0") + "\t" + std::to_string(fb->frame()) +
           "\t" + (fb->is_playing() ? "1" : "0") + "\n";
    else if (auto* k = dynamic_cast<Collider*>(c.get()))
      s += "C\t" + std::to_string(int(k->kind)) + "\t" + fmt(k->size.x) + "\t" + fmt(k->size.y) + "\t" +
           (k->is_trigger ? "1" : "0") + "\t" + fmt(k->size.z) + "\t" + std::to_string(EngineAccess::layer(*k)) + "\t" + fmt(k->friction) + "\n";
    else if (auto* r = dynamic_cast<Rigidbody*>(c.get()))
      s += "R\t" + fmt(r->velocity.x) + "\t" + fmt(r->velocity.y) + "\t" + fmt(r->gravity) + "\t" + fmt(r->bounciness) + "\t" +
           fmt(r->velocity.z) + "\t" + fmt(r->drag) + "\n";
    else if (auto* m = dynamic_cast<Mesh*>(c.get()))
      s += "W\t" + std::to_string(int(m->kind)) + "\t" + std::to_string(m->color.rgb) + "\n";
    else if (auto* li = dynamic_cast<Light*>(c.get()))
      s += "T\t" + std::to_string(li->color.rgb) + "\t" + fmt(li->intensity) + "\n";
    else if (auto* cm = dynamic_cast<Camera*>(c.get()))
    {
      GameObject* tg = cm->target();
      s += "A\t" + fmt(cm->fov) + "\t" + fmt(cm->near) + "\t" + fmt(cm->far) + "\t" + escape(tg ? tg->name : "") + "\t" +
           fmt(cm->offset.x) + "\t" + fmt(cm->offset.y) + "\t" + fmt(cm->offset.z) + "\t" + fmt(cm->lag) + "\t" +
           (cm->look_at_target ? "1" : "0") + "\t" + (cm->limit_bounds ? "1" : "0") + "\t" + fmt(cm->bounds_min.x) + "\t" +
           fmt(cm->bounds_min.y) + "\t" + fmt(cm->bounds_max.x) + "\t" + fmt(cm->bounds_max.y) + "\t" +
           (cm->orthographic ? "1" : "0") + "\t" + fmt(cm->ortho_width) + "\n";
    }
    else if (auto* b = dynamic_cast<Behaviour*>(c.get())) {
      s += "B\t" + b->script_name() + "\n";
      for (auto& f : registry()[b->script_name()].fields) s += std::string("F\t") + f.name + "\t" + f.get(b) + "\n";
    }
  }
}

std::string snapshot(int selected) {
  std::string s = "Z\t" + escape(SceneManager::current_scene()) + "\n";
  GameObject* sel = nullptr;
  for (auto* list : {&objects, &added})
    for (auto* o : *list) {
      if (o->is_destroyed()) continue;
      s += "H\t" + std::to_string(o->id()) + "\t" + escape(o->name) + "\t" + (o->active ? "1" : "0") + "\t" +
           (EngineAccess::from_prefab(*o) ? "1" : "0") + "\t" +
           (EngineAccess::persistent(o->transform().root().game_object()) ? "1" : "0") + "\t" +
           std::to_string(o->transform().parent() ? o->transform().parent()->game_object().id() : 0) + "\n";
      if (o->id() == selected) sel = o;
    }
  if (sel) write_object(s, sel);
  return s;
}

// 再生中にインスペクターで値を変えたとき。path は README.md の「再生中に値を変える」
void set_value(int id, const std::string& path, const std::string& value) {
  GameObject* o = nullptr;
  for (auto* list : {&objects, &added})
    for (auto* x : *list)
      if (x->id() == id && !x->is_destroyed()) o = x;
  if (!o) return;
  auto p = split(path, '.');
  const std::string &a = at(p, 0), &b = at(p, 1);
  auto& t = o->transform();
  if (a == "name") o->name = unescape(value);
  else if (a == "tag") o->tag = unescape(value);
  else if (a == "active") o->active = value == "1";
  else if (a == "tf") {
    if (b == "x") t.position.x = to_f(value);
    else if (b == "y") t.position.y = to_f(value);
    else if (b == "rot") t.rotation = to_f(value);
    else if (b == "anchor") t.anchor = Anchor(std::clamp(to_i(value), 0, 8));
    else if (b == "stretch") t.stretch = Stretch(std::clamp(to_i(value), 0, 3));
    else if (b == "sx") t.scale.x = to_f(value);
    else if (b == "sy") t.scale.y = to_f(value);
    else if (b == "z") t.position.z = to_f(value);
    else if (b == "rx") EngineAccess::rx(t) = to_f(value);
    else if (b == "ry") EngineAccess::ry(t) = to_f(value);
    else if (b == "sz") t.scale.z = to_f(value);
  } else if (a == "mesh") {
    if (auto* m = o->get_component<Mesh>()) {
      if (b == "kind") m->kind = MeshKind(to_i(value));
      else if (b == "color") m->color = Color(std::uint32_t(to_i(value)));
    }
  } else if (a == "light") {
    if (auto* l = o->get_component<Light>()) {
      if (b == "color") l->color = Color(std::uint32_t(to_i(value)));
      else if (b == "intensity") l->intensity = to_f(value);
    }
  } else if (a == "cam") {
    if (auto* c = o->get_component<Camera>()) {
      if (b == "fov") c->fov = to_f(value);
      else if (b == "near") c->near = to_f(value);
      else if (b == "far") c->far = to_f(value);
      else if (b == "ortho") c->orthographic = value == "1";
      else if (b == "owidth") c->ortho_width = to_f(value);
      else if (b == "follow") { c->set_target(nullptr); EngineAccess::follow_name(*c) = unescape(value); }  // 名前で探しなおす
      else if (b == "ox") c->offset.x = to_f(value);
      else if (b == "oy") c->offset.y = to_f(value);
      else if (b == "oz") c->offset.z = to_f(value);
      else if (b == "lag") c->lag = to_f(value);
      else if (b == "look") c->look_at_target = value == "1";
      else if (b == "limit") c->limit_bounds = value == "1";
      else if (b == "minx") c->bounds_min.x = to_f(value);
      else if (b == "miny") c->bounds_min.y = to_f(value);
      else if (b == "maxx") c->bounds_max.x = to_f(value);
      else if (b == "maxy") c->bounds_max.y = to_f(value);
    }
  } else if (a == "shape") {
    if (auto* s = o->get_component<Shape>()) {
      if (b == "kind") s->kind = ShapeKind(to_i(value));
      else if (b == "w") s->size.x = to_f(value);
      else if (b == "h") s->size.y = to_f(value);
      else if (b == "color") s->color = Color(std::uint32_t(to_i(value)));
      else if (b == "order") s->order = to_i(value);
      else if (b == "screen") s->screen = value == "1";
    }
  } else if (a == "spr") {
    if (auto* sp = o->get_component<Sprite>()) {
      if (b == "image") EngineAccess::image(*sp) = unescape(value);
      else if (b == "w") sp->size.x = to_f(value);
      else if (b == "h") sp->size.y = to_f(value);
      else if (b == "color") sp->color = Color(std::uint32_t(to_i(value)));
      else if (b == "order") sp->order = to_i(value);
      else if (b == "flipx") sp->flip_x = value == "1";
      else if (b == "flipy") sp->flip_y = value == "1";
      else if (b == "rx") sp->region.x = to_f(value);
      else if (b == "ry") sp->region.y = to_f(value);
      else if (b == "rw") sp->region.width = to_f(value);
      else if (b == "rh") sp->region.height = to_f(value);
      else if (b == "screen") sp->screen = value == "1";
    }
  } else if (a == "button") {
    if (auto* bn = o->get_component<Button>()) {
      if (b == "interactable") bn->interactable = value == "1";
      else if (b == "normal") bn->normal_color = Color(std::uint32_t(to_i(value)));
      else if (b == "hover") bn->hover_color = Color(std::uint32_t(to_i(value)));
      else if (b == "pressed") bn->pressed_color = Color(std::uint32_t(to_i(value)));
      else if (b == "disabled") bn->disabled_color = Color(std::uint32_t(to_i(value)));
    }
  } else if (a == "au") {
    if (auto* au = o->get_component<AudioSource>()) {
      if (b == "clip") { std::string n = unescape(value); EngineAccess::clip(*au) = find_clip(n) >= 0 ? n : ""; }
      else if (b == "volume") au->volume = to_f(value);
      else if (b == "pitch") au->pitch = to_f(value);
      else if (b == "loop") au->loop = value == "1";
      else if (b == "start") au->play_on_start = value == "1";
      else if (b == "spatial") au->spatial = value == "1";
      else if (b == "min") au->min_distance = to_f(value);
      else if (b == "max") au->max_distance = to_f(value);
    }
  } else if (a == "bar") {
    if (auto* br = o->get_component<Bar>()) {
      if (b == "value") br->value = std::clamp(to_f(value), 0.0f, 1.0f);
      else if (b == "w") br->size.x = to_f(value);
      else if (b == "h") br->size.y = to_f(value);
      else if (b == "fill") br->fill_color = Color(std::uint32_t(to_i(value)));
      else if (b == "back") br->back_color = Color(std::uint32_t(to_i(value)));
      else if (b == "dir") br->direction = BarDirection(std::clamp(to_i(value), 0, 3));
      else if (b == "order") br->order = to_i(value);
      else if (b == "screen") br->screen = value == "1";
    }
  } else if (a == "label") {
    if (auto* l = o->get_component<Label>()) {
      if (b == "text") l->text = unescape(value);
      else if (b == "size") l->size = to_f(value);
      else if (b == "color") l->color = Color(std::uint32_t(to_i(value)));
      else if (b == "order") l->order = to_i(value);
      else if (b == "align") l->align = TextAlign(to_i(value));
      else if (b == "screen") l->screen = value == "1";
    }
  } else if (a == "fb") {
    if (auto* fb = o->get_component<Flipbook>()) {
      if (b == "anim") {
        std::string name = unescape(value);
        EngineAccess::current(*fb) = name;
        if (const AnimDef* an = find_anim(name)) {
          EngineAccess::time(*fb) = 0; EngineAccess::frame(*fb) = 0; EngineAccess::playing(*fb) = true;
          apply_frame(*fb, *an);
        } else {
          EngineAccess::playing(*fb) = false;
        }
      } else if (b == "speed") fb->speed = to_f(value);
      else if (b == "auto") fb->auto_play = value == "1";
    }
  } else if (a == "tm") {
    if (auto* m = o->get_component<Tilemap>()) {
      if (b == "image") EngineAccess::image(*m) = unescape(value);
      else if (b == "tw") m->tile_size.x = to_f(value);
      else if (b == "th") m->tile_size.y = to_f(value);
      else if (b == "order") m->order = to_i(value);
      else if (b == "solid") m->solid = value == "1";
      else if (b == "layer") EngineAccess::layer(*m) = std::clamp(to_i(value), 0, int(layer_names.size()) - 1);
    }
  } else if (a == "col") {
    if (auto* k = o->get_component<Collider>()) {
      if (b == "kind") k->kind = ColliderKind(to_i(value));
      else if (b == "w") k->size.x = to_f(value);
      else if (b == "h") k->size.y = to_f(value);
      else if (b == "d") k->size.z = to_f(value);
      else if (b == "trigger") k->is_trigger = value == "1";
      else if (b == "layer") EngineAccess::layer(*k) = std::clamp(to_i(value), 0, int(layer_names.size()) - 1);
      else if (b == "friction") k->friction = to_f(value);
    }
  } else if (a == "rb") {
    if (auto* r = o->get_component<Rigidbody>()) {
      if (b == "vx") r->velocity.x = to_f(value);
      else if (b == "vy") r->velocity.y = to_f(value);
      else if (b == "vz") r->velocity.z = to_f(value);
      else if (b == "gravity") r->gravity = to_f(value);
      else if (b == "bounciness") r->bounciness = to_f(value);
      else if (b == "drag") r->drag = to_f(value);
    }
  } else if (a == "B" && p.size() == 3) {
    // B.<何番目のスクリプトか>.<フィールド名>
    std::vector<Behaviour*> scripts;
    for (auto& c : EngineAccess::components(*o))
      if (auto s = dynamic_cast<Behaviour*>(c.get())) scripts.push_back(s);
    int index = to_i(b);
    if (index < 0 || index >= int(scripts.size())) return;
    for (auto& f : registry()[scripts[index]->script_name()].fields)
      if (p[2] == f.name) f.set(scripts[index], value);
  }
}

std::string describe_scripts() {
  std::string s;
  for (auto& [name, info] : registry()) {
    s += "B\t" + name + "\n";
    std::unique_ptr<Behaviour> sample(info.make());
    for (auto& f : info.fields) s += std::string("F\t") + f.name + "\t" + f.type + "\t" + f.get(sample.get()) + "\n";
  }
  return s;
}
}  // namespace

// ================= JavaScript から呼ぶ入口 =================
// 文字列は「入力の場所」（gd_input）に JS が書いてから呼ぶ。結果の文字列は gd_output / gd_output_len で読む
extern "C" {
__attribute__((export_name("gd_input"))) char* gd_input(int size) {
  input_buf.assign(size_t(size), '\0');
  return input_buf.data();
}
__attribute__((export_name("gd_output"))) const char* gd_output() { return output_buf.data(); }
__attribute__((export_name("gd_output_len"))) int gd_output_len() { return int(output_buf.size()); }
__attribute__((export_name("gd_scripts"))) void gd_scripts() { output_buf = describe_scripts(); }
// 戻り値: 0 なら成功。1 ならエラー（説明は gd_output）
__attribute__((export_name("gd_load"))) int gd_load(std::uint32_t seed) {
  output_buf = load(input_buf, seed);
  return output_buf.empty() ? 0 : 1;
}
__attribute__((export_name("gd_step"))) int gd_step(float dt, std::uint32_t down, std::uint32_t pressed, float mx, float my,
                                                    int mflags, float lx, float ly) {
  int n = step(dt, down, pressed, mx, my, mflags, lx, ly);
  std::fflush(stdout);
  return n;
}
__attribute__((export_name("gd_cmds"))) float* gd_cmds() { return cmds; }
__attribute__((export_name("gd_texts"))) char* gd_texts() { return texts; }
__attribute__((export_name("gd_overflow"))) int gd_overflow() { return overflow; }
__attribute__((export_name("gd_snapshot"))) void gd_snapshot(int selected) { output_buf = snapshot(selected); }
// 入力: "id\tpath\tvalue"
__attribute__((export_name("gd_set"))) void gd_set() {
  auto p = split(input_buf, '\t');
  set_value(to_i(at(p, 0)), at(p, 1), at(p, 2));
}
// セーブの中身。変わっていなければ 0（gd_output は空）。変わっていれば 1 で、gd_output に キー 値 の行
__attribute__((export_name("gd_take_save"))) int gd_take_save() {
  output_buf.clear();
  if (!save_dirty) return 0;
  save_dirty = false;
  for (auto& [k, v] : save_data) output_buf += escape(k) + "\t" + escape(v) + "\n";
  return 1;
}
// エディタの「Save」から変える。入力: "op\tkey\tvalue"（op: s 書く / d 消す / c 全部消す。key と value は escape 済み）
__attribute__((export_name("gd_set_save"))) void gd_set_save() {
  auto p = split(input_buf, '\t');
  const std::string& op = at(p, 0);
  // キーはスロットを含んだまま（"@2:best" など）
  if (op == "s") { save_data[unescape(at(p, 1))] = unescape(at(p, 2)); save_dirty = true; }
  else if (op == "d") { if (save_data.erase(unescape(at(p, 1)))) save_dirty = true; }
  else if (op == "c") Save::delete_all();
}
// トラップ（プログラムの異常終了）のあとで、どのスクリプトの関数の中だったかを読む
__attribute__((export_name("gd_where"))) void gd_where() { output_buf = where_now; }
}
