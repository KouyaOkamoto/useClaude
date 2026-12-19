// engine.cpp — エンジン本体: シーンの読み込み、毎フレームの処理、当たり判定、描画命令、再生中のインスペクター用の値。
// C# 版（csharp/src/Engine.cs）と同じ動きにする。シーンの形と命令の形は README.md を参照。
//
// 1 フレームの流れ: 入力 → start（まだのもの）→ update → 物理（Rigidbody を動かす・当たり判定・on_collision / on_trigger）
//                  → destroy されたものを外す → （load_scene されていれば）シーンを切りかえる → 描画命令を作る
// destroy したオブジェクトのメモリは、再生を止めるまで解放しない（ポインタを持ち続けても壊れないように）
#include "engine.h"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <set>

struct EngineAccess;

namespace {
enum Op { OP_CLEAR = 1, OP_RECT, OP_ELLIPSE, OP_TEXT, OP_SOUND, OP_BEEP, OP_VIEW, OP_LIGHT, OP_MESH };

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
  std::vector<std::string> shape, label, collider, rigidbody, mesh, light, camera;  // それぞれの行の値（先頭の記号を除く）
  std::vector<std::pair<std::string, std::vector<std::pair<std::string, std::string>>>> scripts;
};

// シーン 1 つ分（名前・背景色・最初にあるオブジェクト）
struct SceneDef {
  std::string name;
  Color background = BLACK;
  std::vector<ObjectDef> objects;
};

// ---- 入力と時間 ----
std::uint32_t keys_down = 0, keys_pressed = 0;
Vector2 mouse;
int mouse_flags = 0;
float delta = 0, elapsed_time = 0;
int frames = 0;
std::uint32_t rng = 2463534242u;

// ---- シーン ----
Color background = BLACK;
bool is_3d = false;  // D 行が 3 なら 3D のプロジェクト
std::vector<SceneDef> scenes;
int current = -1;        // いまのシーン（scenes の番号）
int pending_scene = -1;  // load_scene で次に読むシーン（フレームの終わりに切りかえる）
std::map<std::string, ObjectDef> prefabs;
// セーブ（Save::set_int など）。再生を止めても残すため、変わったら JS に渡す
std::map<std::string, std::string> save_data;
bool save_dirty = false;
std::vector<GameObject*> objects, added;
std::vector<std::unique_ptr<GameObject>> owned;  // 作ったものすべて（止めるまで解放しない）
std::vector<Behaviour*> pending_start;
std::set<long long> contacts, next_contacts;
int next_id = 100000;
std::string error;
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
  static std::string& script_name(Behaviour& b) { return b.script_name_; }
};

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
GameObject* create(const ObjectDef& d, int id) {
  GameObject* go = make_object(id);
  go->name = d.name;
  go->tag = d.tag;
  go->active = d.active;
  go->transform().position = {d.x, d.y, d.z};
  go->transform().set_euler_angles({d.rx, d.ry, d.rot});
  go->transform().scale = {d.sx, d.sy, d.sz};
  if (!d.shape.empty()) {
    auto* s = new Shape();
    s->kind = ShapeKind(to_i(at(d.shape, 0)));
    s->size = {to_f(at(d.shape, 1)), to_f(at(d.shape, 2))};
    s->color = Color(std::uint32_t(to_i(at(d.shape, 3))));
    s->order = to_i(at(d.shape, 4));
    EngineAccess::add(*go, s);
  }
  if (!d.label.empty()) {
    auto* l = new Label();
    l->size = to_f(at(d.label, 0));
    l->color = Color(std::uint32_t(to_i(at(d.label, 1))));
    l->order = to_i(at(d.label, 2));
    l->align = TextAlign(to_i(at(d.label, 3)));
    l->text = unescape(at(d.label, 4));
    EngineAccess::add(*go, l);
  }
  if (!d.collider.empty()) {
    auto* c = new Collider();
    c->kind = ColliderKind(to_i(at(d.collider, 0)));
    c->size = {to_f(at(d.collider, 1)), to_f(at(d.collider, 2)), d.collider.size() > 4 ? to_f(at(d.collider, 4)) : 32.0f};
    c->is_trigger = at(d.collider, 3) == "1";
    EngineAccess::add(*go, c);
  }
  if (!d.rigidbody.empty()) {
    auto* r = new Rigidbody();
    r->velocity = {to_f(at(d.rigidbody, 0)), to_f(at(d.rigidbody, 1)), to_f(at(d.rigidbody, 4))};
    r->gravity = to_f(at(d.rigidbody, 2));
    r->bounciness = to_f(at(d.rigidbody, 3));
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
    EngineAccess::add(*go, c);
  }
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

// シーンに入る: dont_destroy_on_load していないオブジェクトを全部消して、そのシーンのオブジェクトを作る
bool enter(int index) {
  for (auto* list : {&objects, &added})
    for (auto* o : *list)
      if (!EngineAccess::persistent(*o)) EngineAccess::destroy(*o);
  auto gone = [](GameObject* o) { return o->is_destroyed(); };
  objects.erase(std::remove_if(objects.begin(), objects.end(), gone), objects.end());
  added.erase(std::remove_if(added.begin(), added.end(), gone), added.end());
  pending_start.erase(std::remove_if(pending_start.begin(), pending_start.end(),
                                     [](Behaviour* b) { return b->game_object().is_destroyed(); }),
                      pending_start.end());
  contacts.clear();
  current = index;
  background = scenes[index].background;
  std::set<int> used;
  for (auto* list : {&objects, &added})
    for (auto* o : *list) used.insert(o->id());
  for (auto& d : scenes[index].objects) {
    // 残したオブジェクトと番号がかさなるとき（同じシーンを読み直したときなど）は、新しい番号にする
    GameObject* go = create(d, used.count(d.id) ? next_id++ : d.id);
    if (!go) return false;
    objects.push_back(go);
  }
  return true;
}

int scene_index(const std::string& name) {
  for (size_t i = 0; i < scenes.size(); i++)
    if (scenes[i].name == name) return int(i);
  return -1;
}

std::string load(const std::string& text, std::uint32_t seed) {
  objects.clear(); added.clear(); pending_start.clear(); prefabs.clear(); owned.clear();
  scenes.clear(); current = pending_scene = -1;
  save_data.clear(); save_dirty = false;
  contacts.clear(); next_contacts.clear();
  next_id = 100000; frames = 0; elapsed_time = 0; delta = 0;
  keys_down = keys_pressed = 0; mouse_flags = 0;
  rng = seed ? seed : 2463534242u;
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
    else if (k == "M") start = unescape(at(p, 1));
    else if (k == "N") { scenes.push_back({unescape(at(p, 1)), Color(std::uint32_t(to_i(at(p, 2)))), {}}); cur = nullptr; }
    else if (k == "V") save_data[unescape(at(p, 1))] = unescape(at(p, 2));
    else if (k == "O" || k == "P") {
      ObjectDef d;
      d.id = to_i(at(p, 1)); d.name = unescape(at(p, 2)); d.tag = unescape(at(p, 3)); d.active = at(p, 4) == "1";
      d.x = to_f(at(p, 5)); d.y = to_f(at(p, 6)); d.rot = to_f(at(p, 7)); d.sx = to_f(at(p, 8)); d.sy = to_f(at(p, 9));
      if (p.size() > 13) { d.z = to_f(at(p, 10)); d.rx = to_f(at(p, 11)); d.ry = to_f(at(p, 12)); d.sz = to_f(at(p, 13)); }
      if (k == "O") { auto& sc = scene0(); sc.objects.push_back(d); cur = &sc.objects.back(); }
      else { prefabs[d.name] = d; cur = &prefabs[d.name]; }
    } else if (!cur) continue;
    else if (k == "S") cur->shape = rest;
    else if (k == "L") cur->label = rest;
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

std::uint32_t next_random() {
  rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5;
  return rng;
}
float random01() { return float(next_random() >> 8) / float(1 << 24); }

void fail(const std::string& message) {
  std::fprintf(stderr, "%s\n", message.c_str());
  std::abort();
}

template <class F> void call(Behaviour* b, const char* what, F&& f) {
  where_now = b->script_name() + "." + what + "（" + b->game_object().name + "）";
  f();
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
  return go;
}
void destroy(GameObject* obj) {
  if (obj) EngineAccess::destroy(*obj);
}
void dont_destroy_on_load(GameObject* obj) {
  if (obj) EngineAccess::persistent(*obj) = true;
}

namespace SceneManager {
void load_scene(const std::string& name) {
  int i = scene_index(name);
  if (i < 0) {
    std::string names;
    for (auto& sc : scenes) names += (names.empty() ? "" : "・") + sc.name;
    fail("シーン「" + name + "」がありません（Project の Scenes にある名前を書きます。いまあるのは " + names + "）");
  }
  pending_scene = i;
}
const std::string& current_scene() {
  static const std::string none;
  return current < 0 ? none : scenes[current].name;
}
}  // namespace SceneManager

namespace Save {
namespace {
const std::string* get(const std::string& key) {
  auto it = save_data.find(key);
  return it == save_data.end() ? nullptr : &it->second;
}
void put_value(const std::string& key, const std::string& value) {
  save_data[key] = value;
  save_dirty = true;
}
}  // namespace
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
  if (save_data.erase(key)) save_dirty = true;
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
  for (auto* o : alive()) if (o->tag == tag) return o;
  return nullptr;
}
std::vector<GameObject*> find_all_with_tag(const std::string& tag) {
  std::vector<GameObject*> v;
  for (auto* o : alive()) if (o->tag == tag) v.push_back(o);
  return v;
}

namespace Input {
bool get_key(Key k) { return keys_down >> int(k) & 1; }
bool get_key_down(Key k) { return keys_pressed >> int(k) & 1; }
float horizontal() {
  return float(get_key(Key::Right) || get_key(Key::D)) - float(get_key(Key::Left) || get_key(Key::A));
}
float vertical() { return float(get_key(Key::Down) || get_key(Key::S)) - float(get_key(Key::Up) || get_key(Key::W)); }
Vector2 mouse_position() { return mouse; }
bool get_mouse_button() { return mouse_flags & 1; }
bool get_mouse_button_down() { return mouse_flags & 2; }
}  // namespace Input

namespace Time {
float delta_time() { return delta; }
float elapsed() { return elapsed_time; }
int frame_count() { return frames; }
}  // namespace Time

namespace Audio {
void play(Sound s) { put({OP_SOUND, float(int(s))}); }
void beep(float freq, float seconds) { put({OP_BEEP, freq, seconds}); }
}  // namespace Audio

namespace Rand {
float range(float lo, float hi) { return lo + (hi - lo) * random01(); }
int integer(int lo, int hi) { return hi < lo ? lo : lo + int(next_random() % std::uint32_t(hi - lo + 1)); }
bool chance(float p) { return random01() < p; }
}  // namespace Rand

namespace Debug {
void log(const std::string& s) {
  std::fputs(s.c_str(), stdout);
  std::fputc('\n', stdout);
}
}  // namespace Debug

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
void bounce(Rigidbody* rb, Vector3 n) {
  float vn = Vector3::dot(rb->velocity, n);
  if (vn < 0) rb->velocity -= n * ((1 + rb->bounciness) * vn);
  if (is_3d ? n.y > 0.5f : n.y < -0.5f) EngineAccess::set_grounded(*rb, true);  // 下から押し返された
}

// 2D では z の向きにはいつも重なっているものとして、同じ計算で済ませる
constexpr float kFlat = 1e9f;

Vector3 half(const Body& b) {
  auto& s = b.obj->transform().scale;
  auto& z = b.col->size;
  return {std::fabs(z.x * s.x) / 2, std::fabs(z.y * s.y) / 2, is_3d ? std::fabs(z.z * s.z) / 2 : kFlat};
}

Vector3 pos(const Body& b) {
  Vector3 p = b.obj->transform().position;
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

void physics(float dt) {
  for (auto* o : objects) {
    if (!o->active || o->is_destroyed()) continue;
    auto* rb = o->get_component<Rigidbody>();
    if (!rb) continue;
    EngineAccess::set_grounded(*rb, false);
    rb->velocity.y += (is_3d ? -rb->gravity : rb->gravity) * dt;  // 2D は画面の下（+y）、3D は下（-y）
    o->transform().position += rb->velocity * dt;
  }

  std::vector<Body> bodies;
  for (auto* o : objects) {
    if (!o->active || o->is_destroyed()) continue;
    if (auto* col = o->get_component<Collider>()) bodies.push_back({o, col, o->get_component<Rigidbody>()});
  }

  next_contacts.clear();
  for (size_t i = 0; i < bodies.size(); i++) {
    for (size_t j = i + 1; j < bodies.size(); j++) {
      Body a = bodies[i], b = bodies[j];
      if (a.obj->is_destroyed() || b.obj->is_destroyed() || !a.obj->active || !b.obj->active) continue;
      Vector3 normal;
      float depth = 0;
      if (!overlap(a, b, normal, depth)) continue;
      long long key = (long long)std::min(a.obj->id(), b.obj->id()) << 32 | unsigned(std::max(a.obj->id(), b.obj->id()));
      next_contacts.insert(key);
      bool is_new = !contacts.count(key);
      if (a.col->is_trigger || b.col->is_trigger) {
        if (!is_new) continue;
        each(a.obj, "on_trigger", [&](Behaviour* s) { s->on_trigger(b.obj); });
        each(b.obj, "on_trigger", [&](Behaviour* s) { s->on_trigger(a.obj); });
        continue;
      }
      if (a.rb || b.rb) {
        float share_a = !a.rb ? 0 : !b.rb ? 1 : 0.5f;
        a.obj->transform().position += normal * (depth * share_a);
        b.obj->transform().position -= normal * (depth * (1 - share_a));
        if (a.rb) bounce(a.rb, normal);
        if (b.rb) bounce(b.rb, -normal);
      }
      if (!is_new) continue;
      each(a.obj, "on_collision", [&](Behaviour* s) { s->on_collision(Collision{b.obj, normal}); });
      each(b.obj, "on_collision", [&](Behaviour* s) { s->on_collision(Collision{a.obj, -normal}); });
    }
  }
  std::swap(contacts, next_contacts);
}

// ================= 描画 =================

// 3D: カメラ（いちばん上の有効なもの。なければ決まった位置）→ 光 → 形。そのあとの 2D の命令は画面に重ねてかく
void render_3d() {
  Camera* cam = nullptr;
  for (auto* o : objects)
    if (o->active)
      if (auto* c = o->get_component<Camera>()) { cam = c; break; }
  if (cam) {
    auto& t = cam->transform();
    put({OP_VIEW, float(background.rgb), t.position.x, t.position.y, t.position.z, EngineAccess::rx(t), EngineAccess::ry(t),
         t.rotation, cam->fov, cam->near, cam->far});
  } else {
    put({OP_VIEW, float(background.rgb), 0, 1, -10, 0, 0, 0, 60, 0.1f, 1000});
  }
  for (auto* o : objects) {
    if (!o->active) continue;
    auto& t = o->transform();
    for (auto& c : EngineAccess::components(*o)) {
      if (auto* l = dynamic_cast<Light*>(c.get()))
        put({OP_LIGHT, EngineAccess::rx(t), EngineAccess::ry(t), t.rotation, float(l->color.rgb), l->intensity});
      else if (auto* m = dynamic_cast<Mesh*>(c.get()))
        put({OP_MESH, float(int(m->kind)), t.position.x, t.position.y, t.position.z, EngineAccess::rx(t), EngineAccess::ry(t),
             t.rotation, t.scale.x, t.scale.y, t.scale.z, float(m->color.rgb)});
    }
  }
}

void render() {
  if (is_3d) render_3d();
  else put({OP_CLEAR, float(background.rgb)});
  struct Item { int order, seq; Component* c; };
  std::vector<Item> items;
  int seq = 0;
  for (auto* o : objects) {
    if (!o->active) continue;
    for (auto& c : EngineAccess::components(*o)) {
      if (auto* s = dynamic_cast<Shape*>(c.get())) items.push_back({s->order, seq++, s});
      else if (auto* l = dynamic_cast<Label*>(c.get())) items.push_back({l->order, seq++, l});
    }
  }
  std::sort(items.begin(), items.end(), [](const Item& x, const Item& y) {
    return x.order != y.order ? x.order < y.order : x.seq < y.seq;
  });
  for (auto& it : items) {
    auto& t = it.c->transform();
    if (auto* s = dynamic_cast<Shape*>(it.c)) {
      put({float(s->kind == ShapeKind::Circle ? OP_ELLIPSE : OP_RECT), t.position.x, t.position.y, s->size.x * t.scale.x,
           s->size.y * t.scale.y, t.rotation, float(s->color.rgb)});
    } else if (auto* l = dynamic_cast<Label*>(it.c)) {
      put_text(l->text, t.position.x, t.position.y, l->size, l->color, int(l->align));
    }
  }
}

int step(float dt, std::uint32_t down, std::uint32_t pressed, float mx, float my, int mflags) {
  reset_buffer();
  keys_down = down; keys_pressed = pressed; mouse = {mx, my}; mouse_flags = mflags;
  delta = dt;
  objects.insert(objects.end(), added.begin(), added.end());
  added.clear();
  // start は、そのオブジェクトの最初の update の前に 1 回
  while (!pending_start.empty()) {
    auto list = pending_start;
    pending_start.clear();
    for (auto* b : list)
      if (!b->game_object().is_destroyed()) call(b, "start", [&] { b->start(); });
  }
  for (auto* o : std::vector<GameObject*>(objects)) {
    if (!o->active || o->is_destroyed()) continue;
    std::vector<Behaviour*> list;
    for (auto& c : EngineAccess::components(*o))
      if (auto b = dynamic_cast<Behaviour*>(c.get())) list.push_back(b);
    for (auto* b : list)
      if (!o->is_destroyed()) call(b, "update", [&] { b->update(); });
  }
  physics(dt);
  where_now.clear();
  auto gone = [](GameObject* o) { return o->is_destroyed(); };
  objects.erase(std::remove_if(objects.begin(), objects.end(), gone), objects.end());
  added.erase(std::remove_if(added.begin(), added.end(), gone), added.end());
  if (pending_scene >= 0) {
    int next = pending_scene;
    pending_scene = -1;
    if (!enter(next)) fail(error);
    where_now.clear();
  }
  elapsed_time += dt;
  frames++;
  render();
  return ncmds;
}

// ================= 再生中のヒエラルキーとインスペクター =================

void write_object(std::string& s, GameObject* o) {
  auto& t = o->transform();
  s += "O\t" + std::to_string(o->id()) + "\t" + escape(o->name) + "\t" + escape(o->tag) + "\t" + (o->active ? "1" : "0") +
       "\t" + fmt(t.position.x) + "\t" + fmt(t.position.y) + "\t" + fmt(t.rotation) + "\t" + fmt(t.scale.x) + "\t" +
       fmt(t.scale.y) + "\t" + fmt(t.position.z) + "\t" + fmt(EngineAccess::rx(t)) + "\t" + fmt(EngineAccess::ry(t)) + "\t" +
       fmt(t.scale.z) + "\n";
  for (auto& c : EngineAccess::components(*o)) {
    if (auto* sh = dynamic_cast<Shape*>(c.get()))
      s += "S\t" + std::to_string(int(sh->kind)) + "\t" + fmt(sh->size.x) + "\t" + fmt(sh->size.y) + "\t" +
           std::to_string(sh->color.rgb) + "\t" + std::to_string(sh->order) + "\n";
    else if (auto* l = dynamic_cast<Label*>(c.get()))
      s += "L\t" + fmt(l->size) + "\t" + std::to_string(l->color.rgb) + "\t" + std::to_string(l->order) + "\t" +
           std::to_string(int(l->align)) + "\t" + escape(l->text) + "\n";
    else if (auto* k = dynamic_cast<Collider*>(c.get()))
      s += "C\t" + std::to_string(int(k->kind)) + "\t" + fmt(k->size.x) + "\t" + fmt(k->size.y) + "\t" +
           (k->is_trigger ? "1" : "0") + "\t" + fmt(k->size.z) + "\n";
    else if (auto* r = dynamic_cast<Rigidbody*>(c.get()))
      s += "R\t" + fmt(r->velocity.x) + "\t" + fmt(r->velocity.y) + "\t" + fmt(r->gravity) + "\t" + fmt(r->bounciness) + "\t" +
           fmt(r->velocity.z) + "\n";
    else if (auto* m = dynamic_cast<Mesh*>(c.get()))
      s += "W\t" + std::to_string(int(m->kind)) + "\t" + std::to_string(m->color.rgb) + "\n";
    else if (auto* li = dynamic_cast<Light*>(c.get()))
      s += "T\t" + std::to_string(li->color.rgb) + "\t" + fmt(li->intensity) + "\n";
    else if (auto* cm = dynamic_cast<Camera*>(c.get()))
      s += "A\t" + fmt(cm->fov) + "\t" + fmt(cm->near) + "\t" + fmt(cm->far) + "\n";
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
           (EngineAccess::from_prefab(*o) ? "1" : "0") + "\t" + (EngineAccess::persistent(*o) ? "1" : "0") + "\n";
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
    }
  } else if (a == "shape") {
    if (auto* s = o->get_component<Shape>()) {
      if (b == "kind") s->kind = ShapeKind(to_i(value));
      else if (b == "w") s->size.x = to_f(value);
      else if (b == "h") s->size.y = to_f(value);
      else if (b == "color") s->color = Color(std::uint32_t(to_i(value)));
      else if (b == "order") s->order = to_i(value);
    }
  } else if (a == "label") {
    if (auto* l = o->get_component<Label>()) {
      if (b == "text") l->text = unescape(value);
      else if (b == "size") l->size = to_f(value);
      else if (b == "color") l->color = Color(std::uint32_t(to_i(value)));
      else if (b == "order") l->order = to_i(value);
      else if (b == "align") l->align = TextAlign(to_i(value));
    }
  } else if (a == "col") {
    if (auto* k = o->get_component<Collider>()) {
      if (b == "kind") k->kind = ColliderKind(to_i(value));
      else if (b == "w") k->size.x = to_f(value);
      else if (b == "h") k->size.y = to_f(value);
      else if (b == "d") k->size.z = to_f(value);
      else if (b == "trigger") k->is_trigger = value == "1";
    }
  } else if (a == "rb") {
    if (auto* r = o->get_component<Rigidbody>()) {
      if (b == "vx") r->velocity.x = to_f(value);
      else if (b == "vy") r->velocity.y = to_f(value);
      else if (b == "vz") r->velocity.z = to_f(value);
      else if (b == "gravity") r->gravity = to_f(value);
      else if (b == "bounciness") r->bounciness = to_f(value);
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
                                                    int mflags) {
  int n = step(dt, down, pressed, mx, my, mflags);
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
  if (op == "s") Save::set_string(unescape(at(p, 1)), unescape(at(p, 2)));
  else if (op == "d") Save::delete_key(unescape(at(p, 1)));
  else if (op == "c") Save::delete_all();
}
// トラップ（プログラムの異常終了）のあとで、どのスクリプトの関数の中だったかを読む
__attribute__((export_name("gd_where"))) void gd_where() { output_buf = where_now; }
}
