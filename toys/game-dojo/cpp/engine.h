// engine.h — ゲーム道場（C++）でスクリプトから使える型。エンジン本体は engine.cpp。
// C# 版（csharp/src/Api.cs）と同じ並び・同じ意味にしてある（名前の付け方だけ各言語に合わせる）。
//
//   #include "engine.h"
//
//   class Player : public Behaviour {
//    public:
//     float speed = 200;                                   // REGISTER_SCRIPT に書いたフィールドはインスペクターに出る
//     void start() override {}                             // 最初のフレームの前に 1 回
//     void update() override {}                            // 毎フレーム
//     void on_collision(const Collision& c) override {}    // ぶつかった瞬間
//     void on_trigger(GameObject* other) override {}       // トリガーに入った瞬間
//     void on_collision_exit(GameObject* other) override {} // 離れた瞬間（on_trigger_exit も）
//   };
//   REGISTER_SCRIPT(Player, speed);                        // クラス名と、インスペクターに出すフィールド
//
// 2D: 座標はピクセル。画面の左上が (0, 0)、右が x のプラス、下が y のプラス。回転は度（時計回り）。
// 3D: 座標はメートルのつもりの単位。右が x、上が y、奥が z のプラス。回転は度（x・y・z 軸のまわり）。
//     Shape と Label は 3D でも画面に重ねてかく（位置はピクセル。スコアなどの表示に使う）。
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

// ---- 値の型 ----

// 2 次元のベクトル（位置・速さ・向き）
struct Vector2 {
  float x = 0, y = 0;
  constexpr Vector2() = default;
  constexpr Vector2(float x_, float y_) : x(x_), y(y_) {}

  static constexpr Vector2 zero() { return {0, 0}; }
  static constexpr Vector2 one() { return {1, 1}; }
  static constexpr Vector2 up() { return {0, -1}; }  // 画面の上（y は下がプラスなので -1）
  static constexpr Vector2 down() { return {0, 1}; }
  static constexpr Vector2 left() { return {-1, 0}; }
  static constexpr Vector2 right() { return {1, 0}; }

  float length() const { return std::sqrt(x * x + y * y); }
  // 向きはそのままで長さを 1 にしたもの（長さ 0 なら zero）
  Vector2 normalized() const {
    float l = length();
    return l > 1e-6f ? Vector2{x / l, y / l} : zero();
  }

  constexpr Vector2 operator+(Vector2 o) const { return {x + o.x, y + o.y}; }
  constexpr Vector2 operator-(Vector2 o) const { return {x - o.x, y - o.y}; }
  constexpr Vector2 operator-() const { return {-x, -y}; }
  constexpr Vector2 operator*(float k) const { return {x * k, y * k}; }
  constexpr Vector2 operator/(float k) const { return {x / k, y / k}; }
  Vector2& operator+=(Vector2 o) { x += o.x; y += o.y; return *this; }
  Vector2& operator-=(Vector2 o) { x -= o.x; y -= o.y; return *this; }
  Vector2& operator*=(float k) { x *= k; y *= k; return *this; }
  constexpr bool operator==(const Vector2&) const = default;

  static float dot(Vector2 a, Vector2 b) { return a.x * b.x + a.y * b.y; }
  static float distance(Vector2 a, Vector2 b) { return (a - b).length(); }
  // a から b へ t（0〜1）の割合だけ進んだ点
  static Vector2 lerp(Vector2 a, Vector2 b, float t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return a + (b - a) * t;
  }
  // a から b へ、最大 max_distance だけ近づいた点
  static Vector2 move_towards(Vector2 a, Vector2 b, float max_distance) {
    Vector2 d = b - a;
    float l = d.length();
    return l <= max_distance || l < 1e-6f ? b : a + d / l * max_distance;
  }
  // v を、向き normal（長さ 1）の面で跳ね返したもの
  static Vector2 reflect(Vector2 v, Vector2 normal) { return v - normal * (2 * dot(v, normal)); }
  // 角度（度。右が 0、時計回り）の向きの、長さ 1 のベクトル
  static Vector2 from_angle(float degrees) {
    float r = degrees * 3.14159265f / 180;
    return {std::cos(r), std::sin(r)};
  }
  std::string to_string() const;
};
constexpr Vector2 operator*(float k, Vector2 v) { return v * k; }

// 3 次元のベクトル（3D の位置・向き・大きさ）。Vector2 とはそのまま入れかえられる（Vector2 にすると z は消える）
struct Vector3 {
  float x = 0, y = 0, z = 0;
  constexpr Vector3() = default;
  constexpr Vector3(float x_, float y_, float z_ = 0) : x(x_), y(y_), z(z_) {}
  constexpr Vector3(Vector2 v) : x(v.x), y(v.y), z(0) {}
  constexpr operator Vector2() const { return {x, y}; }

  static constexpr Vector3 zero() { return {0, 0, 0}; }
  static constexpr Vector3 one() { return {1, 1, 1}; }
  static constexpr Vector3 up() { return {0, 1, 0}; }  // 3D の上（2D の Vector2::up() とは向きが反対）
  static constexpr Vector3 down() { return {0, -1, 0}; }
  static constexpr Vector3 left() { return {-1, 0, 0}; }
  static constexpr Vector3 right() { return {1, 0, 0}; }
  static constexpr Vector3 forward() { return {0, 0, 1}; }  // 奥
  static constexpr Vector3 back() { return {0, 0, -1}; }

  float length() const { return std::sqrt(x * x + y * y + z * z); }
  // 向きはそのままで長さを 1 にしたもの（長さ 0 なら zero）
  Vector3 normalized() const {
    float l = length();
    return l > 1e-6f ? Vector3{x / l, y / l, z / l} : zero();
  }

  constexpr Vector3 operator+(Vector3 o) const { return {x + o.x, y + o.y, z + o.z}; }
  constexpr Vector3 operator-(Vector3 o) const { return {x - o.x, y - o.y, z - o.z}; }
  constexpr Vector3 operator-() const { return {-x, -y, -z}; }
  constexpr Vector3 operator*(float k) const { return {x * k, y * k, z * k}; }
  constexpr Vector3 operator/(float k) const { return {x / k, y / k, z / k}; }
  Vector3& operator+=(Vector3 o) { x += o.x; y += o.y; z += o.z; return *this; }
  Vector3& operator-=(Vector3 o) { x -= o.x; y -= o.y; z -= o.z; return *this; }
  Vector3& operator*=(float k) { x *= k; y *= k; z *= k; return *this; }
  constexpr bool operator==(const Vector3&) const = default;

  static float dot(Vector3 a, Vector3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  // a と b の両方に直角な向き（外積）
  static Vector3 cross(Vector3 a, Vector3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
  static float distance(Vector3 a, Vector3 b) { return (a - b).length(); }
  // a から b へ t（0〜1）の割合だけ進んだ点
  static Vector3 lerp(Vector3 a, Vector3 b, float t) {
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return a + (b - a) * t;
  }
  // a から b へ、最大 max_distance だけ近づいた点
  static Vector3 move_towards(Vector3 a, Vector3 b, float max_distance) {
    Vector3 d = b - a;
    float l = d.length();
    return l <= max_distance || l < 1e-6f ? b : a + d / l * max_distance;
  }
  std::string to_string() const;
};
constexpr Vector3 operator*(float k, Vector3 v) { return v * k; }
// Vector2 とまぜたとき（2D のスクリプトの transform().position + Vector2{...} など）は Vector3 にする
constexpr Vector3 operator+(Vector3 a, Vector2 b) { return a + Vector3(b); }
constexpr Vector3 operator+(Vector2 a, Vector3 b) { return Vector3(a) + b; }
constexpr Vector3 operator-(Vector3 a, Vector2 b) { return a - Vector3(b); }
constexpr Vector3 operator-(Vector2 a, Vector3 b) { return Vector3(a) - b; }
constexpr bool operator==(Vector3 a, Vector2 b) { return a == Vector3(b); }

// 色。Color(255, 128, 0) か、RED のような名前で書く
struct Color {
  std::uint32_t rgb = 0;  // 0xRRGGBB
  constexpr Color() = default;
  constexpr Color(std::uint32_t v) : rgb(v & 0xffffff) {}
  constexpr Color(int r, int g, int b) : rgb((clamp(r) << 16) | (clamp(g) << 8) | clamp(b)) {}
  constexpr int r() const { return (rgb >> 16) & 255; }
  constexpr int g() const { return (rgb >> 8) & 255; }
  constexpr int b() const { return rgb & 255; }
  constexpr bool operator==(const Color&) const = default;

 private:
  static constexpr std::uint32_t clamp(int v) { return std::uint32_t(v < 0 ? 0 : v > 255 ? 255 : v); }
};
constexpr Color BLACK{0x000000u}, WHITE{0xffffffu}, GRAY{0x808080u}, DARKGRAY{0x404040u}, RED{0xe53935u},
    ORANGE{0xfb8c00u}, YELLOW{0xfdd835u}, GREEN{0x43a047u}, SKYBLUE{0x4fc3f7u}, BLUE{0x1e88e5u}, PURPLE{0x8e24aau},
    PINK{0xf06292u}, BROWN{0x795548u}, NAVY{0x1a237eu};

enum class Key {
  Left, Right, Up, Down, Space, Enter, Z, X, C, A, S, D, W, Shift, Escape,
  // ゲームパッド（標準の並び。A は下のボタン、L / R は肩のボタン、上下左右は十字キー）
  PadA, PadB, PadX, PadY, PadL, PadR, PadStart, PadSelect, PadUp, PadDown, PadLeft, PadRight,
};
enum class Sound { Coin, Jump, Hit, Explode, Shoot, Select };
enum class ShapeKind { Rect, Circle };
enum class ColliderKind { Box, Circle, Sphere = Circle };
enum class TextAlign { Left, Center };
enum class MeshKind { Box, Sphere, Plane, Cylinder };
enum class BarDirection { LeftToRight, RightToLeft, BottomToTop, TopToBottom };
// アンカー: 親のないオブジェクトの position を、画面のどこから測るか（TopLeft なら今までどおり画面の左上から）
enum class Anchor { TopLeft, Top, TopRight, Left, Center, Right, BottomLeft, Bottom, BottomRight };
// 画面に合わせて伸ばす向き。伸ばすと Shape・Sprite・Bar の幅（高さ）は「画面の幅（高さ）+ size」になる
enum class Stretch { None, Horizontal, Vertical, Both };

// ---- ゲームオブジェクトとコンポーネント ----

class GameObject;
class Transform;

class Component {
 public:
  virtual ~Component() = default;
  GameObject& game_object() const { return *owner_; }
  Transform& transform() const;
  template <class T> T* get_component() const;
  template <class T> std::vector<T*> get_components() const;

 private:
  friend class GameObject;
  friend struct EngineAccess;
  GameObject* owner_ = nullptr;
};

class Transform : public Component {
 public:
  Vector3 position;        // 位置。親がいれば親からの位置（親の回転・大きさの中で）、いなければワールドの位置。2D では x・y だけ使う
  float rotation = 0;      // 2D の回転（度。時計回り）。3D では z 軸のまわりの回転（euler_angles().z と同じ）。親がいれば親からの回転
  Vector3 scale{1, 1, 1};  // 大きさの倍率。親がいれば親の大きさにさらにかける。2D では x・y だけ使う
  // アンカー（親がないときだけ効く。3D のプロジェクトでは画面に重ねる 2D に使う）。Center なら position は画面の真ん中からの位置。画面の大きさが変わってもついて動く。変えても position はそのまま
  Anchor anchor = Anchor::TopLeft;
  // 画面に合わせて伸ばす（親がないときだけ）。Horizontal なら横の位置は画面の真ん中から測り、Shape・Sprite・Bar の幅は 画面の幅 + size.x
  Stretch stretch = Stretch::None;

  // 3D の回転（度）。z 軸 → x 軸 → y 軸の順にまわす
  Vector3 euler_angles() const { return {rx_, ry_, rotation}; }
  void set_euler_angles(Vector3 e) { rx_ = e.x; ry_ = e.y; rotation = e.z; }
  void translate(Vector3 delta) { position += delta; }
  // いまの向きから、さらに x・y・z 軸のまわりにまわす（度）
  void rotate(float x, float y, float z) { rx_ += x; ry_ += y; rotation += z; }
  // 3D で target（ワールドの位置）の方を向く（z 軸のまわりの回転は 0 にする）
  void look_at(Vector3 target);
  // 3D でこのオブジェクトが向いている前（ワールドの向き。回転 0 なら Vector3::forward()）
  Vector3 forward() const;
  Vector3 right() const;
  Vector3 up() const;

  // ---- 親子 ----
  Transform* parent() const { return parent_; }  // 親（いなければ nullptr）
  Transform& root();                             // いちばん上の親（親がいなければ自分）
  int child_count() const { return int(children_.size()); }
  Transform* get_child(int index) const;         // index 番目（0 から）の子
  std::vector<Transform*> children() const { return children_; }  // 子の一覧（その時点の写し）
  Transform* find(const std::string& path) const;  // 名前で子を探す。"Arm/Hand" のように / で孫もたどれる。なければ nullptr
  // 親を変える（nullptr で親から外す）。keep_world なら画面の上の位置・向き・大きさは変えない（position などを付けかえる）
  void set_parent(Transform* parent, bool keep_world = true);

  Vector3 world_position() const;  // ワールドの位置（親の位置・回転・大きさを全部かけたもの）
  void set_world_position(Vector3 p);
  float world_rotation() const;    // ワールドの回転（2D の回転・3D の z 軸のまわり）
  void set_world_rotation(float r);
  Vector3 world_euler_angles() const;  // ワールドの 3D の回転（度）
  void set_world_euler_angles(Vector3 e);
  Vector3 world_scale() const;     // ワールドの大きさ（親の大きさを全部かけたもの）
  Vector3 transform_point(Vector3 p) const;          // このオブジェクトから見た位置 → ワールドの位置
  Vector3 inverse_transform_point(Vector3 p) const;  // ワールドの位置 → このオブジェクトから見た位置

 private:
  friend struct EngineAccess;
  float rx_ = 0, ry_ = 0;
  Transform* parent_ = nullptr;
  std::vector<Transform*> children_;
  void world(Vector3& pos, Vector3& euler, Vector3& scale) const;
};

// 四角か円をかく。大きさは size × transform().scale。order が大きいほど手前
class Shape : public Component {
 public:
  ShapeKind kind = ShapeKind::Rect;
  Vector2 size{32, 32};
  Color color = WHITE;
  int order = 0;
  bool screen = false;  // true なら画面に固定する（2D でカメラが動いても動かない。スコアなどの表示に使う）。3D ではいつも画面に固定
};

// 文字をかく。位置は transform().position（align が Left なら左上、Center なら上の真ん中）
class Label : public Component {
 public:
  std::string text;
  float size = 16;
  Color color = WHITE;
  int order = 100;
  TextAlign align = TextAlign::Left;
  bool screen = false;  // true なら画面に固定する（2D でカメラが動いても動かない。スコアなどの表示に使う）。3D ではいつも画面に固定
};

// 四角い範囲（Sprite の region などで使う）。x, y は左上、width, height は大きさ（ピクセル）
struct Rect {
  float x = 0, y = 0, width = 0, height = 0;
};

// 画像をかく。画像はコンテンツブラウザでインポートしたもので、名前（image）で選ぶ。
// 大きさは size × transform().scale。color は画像にかける色（白ならそのまま）。region の大きさが 0 なら画像の全部を使う
class Sprite : public Component {
 public:
  const std::string& image() const { return image_; }
  void set_image(const std::string& name);  // コンテンツブラウザにある名前（ないとエラー。"" なら何もかかない）
  Vector2 size{32, 32};
  Color color = WHITE;
  int order = 0;
  bool flip_x = false, flip_y = false;  // 左右 / 上下を反転してかく（キャラクターの向きを変えるなど）
  Rect region;  // 画像の中の使う範囲（ピクセル。絵を並べたシートから 1 つを切り出す）。大きさ 0 なら全部
  bool screen = false;  // true なら画面に固定する（2D でカメラが動いても動かない）。3D ではいつも画面に固定
  Vector2 image_size() const;  // いまの画像の大きさ（ピクセル。画像がなければ 0）

 private:
  friend struct EngineAccess;
  std::string image_;
};

// パラパラアニメ。同じオブジェクトの Sprite の画像と region を、アニメ（コンテンツブラウザのアセット）のコマに合わせて書きかえる
class Flipbook : public Component {
 public:
  float speed = 1;         // 速さの倍率（1 がアニメの fps どおり。2 なら 2 倍の速さ、0 なら止まる）
  bool auto_play = true;   // はじめから再生するか（シーンに置いたとき・instantiate したとき）
  void play(const std::string& name);  // アニメを最初から再生する（ない名前はエラー）。同じアニメを再生中なら何もしない（update で毎フレーム呼んでよい）
  void play();                         // 止めたところから続きを再生する（最後まで行って止まっていたら最初から）
  void pause() { playing_ = false; }   // いまのコマで止める
  void stop();                         // 止めて、最初のコマにもどす
  const std::string& current() const { return current_; }  // いまのアニメの名前（"" なら何もない）
  bool is_playing() const { return playing_; }  // 再生中か（くり返さないアニメは、最後のコマまで行くと false になる）
  int frame() const { return frame_; }          // いまのコマの番号（0 から）
  void set_frame(int frame);                    // そのコマに飛ぶ
  int frame_count() const;                      // いまのアニメのコマの数

 private:
  friend struct EngineAccess;
  std::string current_;
  float time_ = 0;
  int frame_ = 0;
  bool playing_ = false;
};

// 押せるボタン。同じオブジェクトの Shape か Sprite の形のところを、マウス（タッチ）で押して離すと
// スクリプトの on_click() が呼ばれる。色は Shape（Sprite）の color を、ふつう・乗った・押している・押せないの色に変えて見せる。
// 重なっていれば、いちばん手前（order が大きい）のボタンだけが押される。ボタンで押し始めたあいだ、Input の get_mouse_button などは false になる
class Button : public Component {
 public:
  bool interactable = true;  // false なら押せない（disabled_color になる）
  Color normal_color = Color(0x3b82f6);
  Color hover_color = Color(0x60a5fa);
  Color pressed_color = Color(0x1d4ed8);
  Color disabled_color = Color(0x4b5563);
  bool is_hovered() const { return hovered_; }  // マウスが上に乗っているか
  bool is_pressed() const { return pressed_; }  // 押しているあいだ true
  bool was_clicked() const { return clicked_; } // このフレームで押された（on_click が呼ばれた）なら true

 private:
  friend struct EngineAccess;
  bool hovered_ = false, pressed_ = false, clicked_ = false;
};

// HP やゲージのバー。size の四角の後ろを back_color で、value（0〜1）の分だけを fill_color でかく。
// 位置は transform().position（真ん中）。大きさは size × transform().scale
class Bar : public Component {
 public:
  float value = 1;  // 0〜1（外の値は 0 か 1 として、かく）
  Vector2 size{120, 12};
  Color fill_color = Color(0x22c55e);
  Color back_color = Color(0x1f2937);
  BarDirection direction = BarDirection::LeftToRight;  // どちらから伸びるか
  int order = 100;
  bool screen = true;  // true なら画面に固定する（3D ではいつも画面に固定）
};

// 音を鳴らす部品。clip（インポートした音の名前）を play() で鳴らす。
// spatial なら、カメラ（2D は映している真ん中）から min_distance までは同じ大きさで、max_distance で聞こえなくなる。左右にも振る
class AudioSource : public Component {
 public:
  const std::string& clip() const { return clip_; }
  void set_clip(const std::string& name);  // コンテンツブラウザにある名前（ないとエラー。"" なら鳴らない）
  float volume = 1;
  float pitch = 1;            // 速さ（2 で 1 オクターブ高く）
  bool loop = false;
  bool play_on_start = false;  // true なら、有効になったとき（シーンに出たとき）に鳴らす
  bool spatial = false;        // true なら距離で小さくする
  float min_distance = 100, max_distance = 600;
  void play();                // clip を鳴らす（鳴っていれば、はじめから）
  void stop();
  bool is_playing() const;    // play() で鳴らした音がまだ鳴っているか
  void play_one_shot(const std::string& name, float volume = 1);  // この場所で、別の音を 1 回鳴らす（clip の音は止めない）

 private:
  friend struct EngineAccess;
  std::string clip_;
  int voice_ = 0;
  bool was_active_ = false;
};

// プレイヤーの始まる所の印。シーンの設定（Game Mode）で「プレイヤー」のプレハブを決めておくと、シーンが始まるときにここへ出る。
// いくつもあるときは、ヒエラルキーでいちばん上の有効なもの（load_scene や GameMode::set_start_name で、オブジェクトの名前で選べる）
class PlayerStart : public Component {};

// タイルマップ（2D）。タイルセットの画像を tile_size のマスに切って、列 × 行のマス目に並べてかく。
// 位置（transform）はマップ全体の中心。マスの大きさは tile_size × transform().scale。回転は効かない。
// マス (x, y) は左上が (0, 0)、右が +x、下が +y。タイルの番号は画像の左上のマスが 0 で、右へ、下の段へと数える。-1 は空き
class Tilemap : public Component {
 public:
  const std::string& image() const { return image_; }
  void set_image(const std::string& name);  // タイルセットの画像（コンテンツブラウザにある名前。ないとエラー）
  Vector2 tile_size{16, 16};  // 1 マスの大きさ（ピクセル）。画像をこの大きさで切り、マップにもこの大きさ（× scale）で並べる
  int order = 0;
  bool solid = false;  // true なら、タイルのあるマスに当たり判定がある（Rigidbody のあるものを押し返す）
  const std::string& layer() const;  // 当たり判定のレイヤー（Collider と同じ）
  void set_layer(const std::string& name);
  int columns() const { return cols_; }  // 列の数（横のマスの数）
  int rows() const { return rows_; }     // 行の数（縦のマスの数）
  // マス (x, y) のタイルの番号（空き・マップの外なら -1）
  int get_tile(int x, int y) const { return x >= 0 && y >= 0 && x < cols_ && y < rows_ ? tiles_[y * cols_ + x] : -1; }
  // マス (x, y) にタイルを置く（-1 で消す）。マップの外なら何もしない
  void set_tile(int x, int y, int tile) {
    if (x >= 0 && y >= 0 && x < cols_ && y < rows_) tiles_[y * cols_ + x] = tile < 0 ? -1 : tile;
  }
  Vector2 world_to_cell(Vector2 position) const;  // ワールドの位置が入っているマス（x が列、y が行。マップの外でも数を返す）
  Vector2 cell_to_world(int x, int y) const;      // マス (x, y) の中心のワールドの位置
  int get_tile_at(Vector2 position) const {       // ワールドの位置にあるタイルの番号
    Vector2 c = world_to_cell(position);
    return get_tile((int)c.x, (int)c.y);
  }
  void set_tile_at(Vector2 position, int tile) {  // ワールドの位置のマスにタイルを置く（-1 で消す）
    Vector2 c = world_to_cell(position);
    set_tile((int)c.x, (int)c.y, tile);
  }

 private:
  friend struct EngineAccess;
  std::string image_;
  int cols_ = 0, rows_ = 0, layer_ = 0;
  std::vector<int> tiles_;
};

// 3D の形をかく（3D のプロジェクトだけ）。大きさは 1 × transform().scale（Plane は横 1 × 奥 1 の床）
class Mesh : public Component {
 public:
  MeshKind kind = MeshKind::Box;
  Color color = WHITE;
};

// 3D の光（太陽のように、どこでも同じ向きから当たる）。向きは transform().forward()
class Light : public Component {
 public:
  Color color = WHITE;
  float intensity = 1;  // 明るさ（1 がふつう）
};

// カメラ。いちばん上の（有効な）カメラから見た様子をかく（Camera::switch_to で切りかえられる）。
// 3D では向きは transform().forward()。2D では transform() の位置が画面の真ん中になる（カメラがなければ (240, 180)）
class Camera : public Component {
 public:
  float fov = 60;                  // 縦の見える角度（度。3D だけ）
  float near = 0.1f, far = 1000;  // これより近い・遠いものはかかない（3D だけ）
  bool orthographic = false;       // true なら正投影（遠近をつけない。遠くても同じ大きさ。3D だけ）。fov のかわりに ortho_width で広さを決める
  float ortho_width = 16;          // 正投影のとき、画面の横幅に入る長さ（3D だけ）
  Vector3 offset;                  // 追いかける相手からどれだけ離れた所にいるか（2D は z を使わない）
  float lag = 0;                   // 追いつくまでの遅れ（だいたいの秒数。0 ならぴったり付いていく）
  bool look_at_target = true;      // 3D で、いつも相手の方を向く
  bool limit_bounds = false;       // 2D で、映す範囲（480 × 360）を bounds_min〜bounds_max の四角（ワールドの座標）の中に限る
  Vector2 bounds_min, bounds_max{480, 360};

  // 追いかける相手（nullptr なら追いかけない）。インスペクターの Follow で選んだものが入る
  GameObject* target() const;
  void set_target(GameObject* t) { target_ = t; follow_name_.clear(); snapped_ = false; }
  // いまゲーム画面を映しているカメラ（なければ nullptr）
  static Camera* current();
  // このカメラに切りかえる。blend_time 秒かけて、いまの見え方からなめらかに移る（0 ならすぐ）
  static void switch_to(Camera* camera, float blend_time = 0);
  // 画面を揺らす。strength は揺れの大きさ（2D はピクセル、3D は長さ）、seconds 秒かけて小さくなって止まる。
  // 画面に固定したもの（screen）は揺れない
  static void shake(float strength, float seconds);

 private:
  friend struct EngineAccess;
  mutable GameObject* target_ = nullptr;
  std::string follow_name_;
  bool snapped_ = false;
};

// 当たり判定の形。回転は無視する（いつも軸にそろった四角・円。3D では箱・球）
class Collider : public Component {
 public:
  ColliderKind kind = ColliderKind::Box;
  Vector3 size{32, 32, 32};  // 大きさ（× transform().scale）。2D では z を使わない
  bool is_trigger = false;  // true ならすり抜けて、on_trigger だけ呼ばれる
  float friction = 0;       // 摩擦（0: つるつる 〜 1: よく止まる）。ぶつかった 2 つのうち大きい方が効き、面に沿った速さを落とす
  // コリジョンのレイヤー（プロジェクトの設定で作る。はじめは "Default"）。レイヤーの組ごとに、ぶつかる・重なるだけ・無視するが決まる
  const std::string& layer() const;
  void set_layer(const std::string& name);

 private:
  friend struct EngineAccess;
  int layer_ = 0;
};

// 速さと重力で動く。Collider があれば、ほかの（トリガーでない）Collider に押し返される
class Rigidbody : public Component {
 public:
  Vector3 velocity;
  float gravity = 0;     // 下向きの重力（1 秒あたりに速さが増える量）。2D は +y、3D は -y の向きにかかる
  float bounciness = 0;  // 跳ね返り（0: 止まる 〜 1: 同じ速さで跳ね返る）
  float drag = 0;        // 空気の抵抗（0 なら減らない）。1 秒に速さの drag 倍ぶん減る。重力で落ちる速さにも効く
  bool grounded() const { return grounded_; }  // このフレームで、下にあるものの上に乗ったら true

 private:
  friend struct EngineAccess;
  bool grounded_ = false;
};

// ぶつかった相手と、相手からこちらへ向かう向き（長さ 1）
struct Collision {
  GameObject* other;
  Vector3 normal;
};

// レイキャストで当たったもの・当たった点・その面の向き（長さ 1）・始点からの距離
struct RaycastHit {
  GameObject* game_object = nullptr;
  Vector3 point;
  Vector3 normal;
  float distance = 0;
};

// 当たり判定を調べる（線を飛ばして、最初に当たる Collider を探す）
namespace Physics {
// origin から direction の向きに max_distance まで線を飛ばし、最初に当たった Collider を hit に入れる。
// layers を書くと（{"Ground", "Enemy"} のように）、そのレイヤーの Collider だけに当たる。
// Trigger と、origin を中に含む Collider（自分自身など）には当たらない
bool raycast(Vector3 origin, Vector3 direction, float max_distance, RaycastHit& hit, const std::vector<std::string>& layers = {});
// start から end まで線を飛ばす（raycast と同じ。向きと長さを 2 つの点で書く）
bool linecast(Vector3 start, Vector3 end, RaycastHit& hit, const std::vector<std::string>& layers = {});
// シーンの設定（シーンを切りかえるとその設定にもどる）
float gravity_scale();                // 重力の倍率（全部の Rigidbody の gravity にかける。0.3 なら月のように軽く）
void set_gravity_scale(float scale);
bool kill_z_enabled();                // Kill Z を使うか。true なら、Rigidbody のあるものが kill_z より下に落ちたら destroy する
void set_kill_z_enabled(bool enabled);
float kill_z();                       // Kill Z の高さ。2D は y がこれより大きく（画面の下へ）、3D は y がこれより小さくなったら消える
void set_kill_z(float z);
}  // namespace Physics

// あなたのスクリプトの元になるクラス
class Behaviour : public Component {
 public:
  virtual void start() {}
  virtual void update() {}
  virtual void on_collision(const Collision& collision) {}
  virtual void on_trigger(GameObject* other) {}
  virtual void on_collision_exit(GameObject* other) {}  // ぶつかっていた相手と離れたとき（相手が destroy されたり無効になったりしたときも）
  virtual void on_trigger_exit(GameObject* other) {}    // トリガーで重なっていた相手と離れたとき（同じ）
  virtual void on_click() {}  // このオブジェクトの Button が押されたとき（押して、ボタンの上で離したとき）
  const std::string& script_name() const { return script_name_; }

  // seconds 秒たったら fn を呼ぶ（loop が true なら seconds 秒ごとに）。戻り値はタイマーの番号（clear_timer で止める）。
  // このオブジェクトが destroy されたら止まる（シーンを切りかえたときも）。例: set_timer(2, [this] { fire(); }, true);
  int set_timer(float seconds, std::function<void()> fn, bool loop = false);
  void clear_timer(int timer);                // タイマーを止める（もう止まっていても何もしない）
  bool is_timer_active(int timer) const;      // タイマーがまだ動いているか
  float get_timer_remaining(int timer) const; // タイマーが次に呼ぶまでの秒数（止まっていれば -1）

 private:
  friend struct EngineAccess;
  std::string script_name_;
};

class GameObject {
 public:
  int id() const { return id_; }
  std::string name;
  std::string tag;  // タグ。いくつも付けるときは "Enemy,Boss" のように , でつなぐ。"Enemy.Flying" のように . で階層にできる
  bool active = true;  // false のあいだは update も当たり判定も描画もされない（子も止まる）
  bool active_in_hierarchy() const;  // 自分と親が全部 active か（親を無効にすると子も止まる）
  Transform& transform() { return *transform_; }
  bool is_destroyed() const { return destroyed_; }  // destroy されたら true（そのオブジェクトはもう使わない）
  void set_active(bool a) { active = a; }
  std::vector<std::string> tags() const;          // タグの一覧（tag を , で分けたもの）
  bool has_tag(const std::string& t) const;       // タグを持っているか。"Enemy" は "Enemy" にも "Enemy.Flying" にも当たる
  void add_tag(const std::string& t);             // タグを足す（もうあれば何もしない）
  void remove_tag(const std::string& t);          // タグを外す（同じ名前のものだけ。下の階層は残る）

  // 付いているコンポーネント（スクリプトを含む）を探す。なければ nullptr
  template <class T> T* get_component() const {
    for (auto& c : components_)
      if (auto p = dynamic_cast<T*>(c.get())) return p;
    return nullptr;
  }
  // 付いているコンポーネントのうち、T のもの（共通の親クラス・インターフェースでもよい）を全部。付いている順
  template <class T> std::vector<T*> get_components() const {
    std::vector<T*> v;
    for (auto& c : components_)
      if (auto p = dynamic_cast<T*>(c.get())) v.push_back(p);
    return v;
  }

 private:
  friend struct EngineAccess;
  int id_ = 0;
  bool destroyed_ = false;
  bool from_prefab_ = false;
  bool persistent_ = false;  // dont_destroy_on_load したもの
  std::vector<std::unique_ptr<Component>> components_;
  Transform* transform_ = nullptr;
};

inline Transform& Component::transform() const { return owner_->transform(); }
template <class T> T* Component::get_component() const { return owner_->get_component<T>(); }
template <class T> std::vector<T*> Component::get_components() const { return owner_->get_components<T>(); }

// ---- シーンの操作 ----

GameObject* instantiate(const std::string& prefab, Vector3 position);  // プレハブ（Project の Prefabs）から作る
void destroy(GameObject* obj);                                          // フレームの終わりに消える
GameObject* find(const std::string& name);                              // なければ nullptr
GameObject* find_with_tag(const std::string& tag);  // has_tag と同じく下の階層も当たる
std::vector<GameObject*> find_all_with_tag(const std::string& tag);
namespace gd { std::vector<GameObject*> live_objects(); }  // エンジンが使う（destroy されていないもの全部）
// シーンにある T のコンポーネント（共通の親クラス・インターフェースでもよい）を全部。destroy されたものは入らない（無効なものは入る）
template <class T> std::vector<T*> find_all_of_type() {
  std::vector<T*> v;
  for (GameObject* o : gd::live_objects())
    for (T* p : o->get_components<T>()) v.push_back(p);
  return v;
}
void dont_destroy_on_load(GameObject* obj);  // シーンを切りかえても消さない（スコアやクリアの記録を持つオブジェクトなど）

// ---- シーンとセーブ ----

namespace SceneManager {
// シーン（Project の Scenes）を切りかえる。このフレームの終わりに、dont_destroy_on_load したもの以外を消して読み込む
// start を書くと、その名前の PlayerStart からプレイヤーを始める（扉で部屋を行き来するなど）
void load_scene(const std::string& name, const std::string& start = "");
const std::string& current_scene();  // いまのシーンの名前
}  // namespace SceneManager

// シーンの設定の Game Mode。「プレイヤー」のプレハブは PlayerStart に、「ルール」のプレハブはシーンに 1 つ、シーンが始まるときに自動で作られる
namespace GameMode {
GameObject* player();                 // いまのプレイヤー（いない・destroy されたなら nullptr）
void set_player(GameObject* obj);     // 自分で作ったものをプレイヤーにする
GameObject* current();                // ルールのオブジェクト（決めていなければ nullptr）
const std::string& start_name();      // 次の respawn で使う PlayerStart のオブジェクトの名前。シーンを切りかえるともどる
void set_start_name(const std::string& name);  // チェックポイントに触れたら入れる（"" ならいちばん上のもの）
GameObject* respawn(const std::string& start = "");  // プレイヤーを PlayerStart から出しなおす（いまのプレイヤーは destroy する）
}  // namespace GameMode

// 再生を止めても、ページを読み直しても残る値（ブラウザに保存する）。エディタの「Save」で見たり変えたりできる
namespace Save {
void set_int(const std::string& key, int value);
int get_int(const std::string& key, int default_value = 0);
void set_float(const std::string& key, float value);
float get_float(const std::string& key, float default_value = 0);
void set_string(const std::string& key, const std::string& value);
std::string get_string(const std::string& key, const std::string& default_value = "");
bool has_key(const std::string& key);
void delete_key(const std::string& key);
void delete_all();  // 全部のスロットの値を消す
// スロット: set_slot(2) のあとの set_〜・get_〜・has_key・delete_key は、スロット 2 の値を使う（セーブデータを 3 つ持つ、など）
int slot();                 // いま使うスロット（0〜99。はじめは 0。再生を始めるたびに 0 にもどる）
void set_slot(int slot);
std::vector<int> slots();   // 値が 1 つでも入っているスロットの番号（小さい順）
bool has_slot(int slot);    // そのスロットに値が 1 つでも入っているか
void delete_slot(int slot); // そのスロットの値を全部消す
}  // namespace Save

// ---- 入力・時間・音など ----

namespace Input {
bool get_key(Key key);        // 押している間ずっと true
bool get_key_down(Key key);   // 押した瞬間のフレームだけ true
float horizontal();           // ←→ で -1 / 0 / 1（A・D キー、ゲームパッドの十字キーと左スティックでも）
float vertical();             // ↑↓ で -1 / 0 / 1（W・S キー、ゲームパッドでも。上が -1）
Vector2 left_stick();         // ゲームパッドの左スティック（-1〜1。上が -1。少しだけ倒したときは 0）
// 入力アクション（プロジェクトの設定の「入力」で、名前にキーを割り当てる）。ない名前はエラー
bool get_action(const std::string& name);       // 押している間ずっと true（軸のアクションは 0 でなければ true）
bool get_action_down(const std::string& name);  // 押した瞬間のフレームだけ true
bool get_action_up(const std::string& name);    // 離した瞬間のフレームだけ true
float get_axis(const std::string& name);        // 軸のアクションの値（-1〜1）。ボタンのアクションは押していれば 1
Vector2 mouse_position();
bool get_mouse_button();
bool get_mouse_button_down();
bool mouse_over_ui();  // マウスが Button の上にあるか（ボタンを押しているあいだも true）
}  // namespace Input

namespace Time {
float delta_time();  // 前のフレームからの秒数（だいたい 1/60）
float elapsed();     // 再生してからの秒数
int frame_count();
}  // namespace Time

namespace Audio {
void play(Sound sound);  // はじめから入っている効果音
void beep(float freq, float seconds);
// インポートした音（コンテンツブラウザの名前）を 1 回鳴らす。volume は 0〜1、pitch は速さ（2 で 1 オクターブ高く・倍の速さ）
void play(const std::string& name, float volume = 1, float pitch = 1);
inline void play(const char* name, float volume = 1, float pitch = 1) { play(std::string(name), volume, pitch); }
// position（ワールドの位置）で鳴らす。カメラから遠いほど小さく、右にあれば右から聞こえる
void play_at(const std::string& name, Vector3 position, float volume = 1, float pitch = 1);
// BGM をくり返し鳴らす（前の BGM は fade 秒で小さくして止める）。同じ BGM が鳴っていれば音量だけ変える。シーンを切りかえても続く
void play_music(const std::string& name, float volume = 1, float fade = 0.5f);
void stop_music(float fade = 0.5f);  // BGM を fade 秒で小さくして止める
std::string music();                 // いま鳴っている BGM の名前（なければ ""）
float music_volume();                // BGM の音量（0〜1）
void set_music_volume(float volume);
float length(const std::string& name);  // インポートした音の長さ（秒）
void stop_all();                        // 鳴っている音を全部止める（BGM も）
}  // namespace Audio

namespace Rand {
float range(float lo, float hi);  // lo 以上 hi 未満の小数
int integer(int lo, int hi);      // lo 以上 hi 以下の整数
bool chance(float p);             // 確率 p（0〜1）で true
// 種を決める。同じ種なら、このあとの range・integer・chance は毎回同じ並びになる（決めなければ、再生するたびに変わる）
void seed(int seed);
}  // namespace Rand

// 種を決めて使う、自分だけの乱数の並び。ほかで Rand を何回使っても、こちらの並びは変わらない
// （ステージの形は RandomStream、敵の動きは Rand、のように分ける）
class RandomStream {
 public:
  explicit RandomStream(int seed = 0) { reset(seed); }
  int seed() const { return seed_; }  // いまの並びの種
  void reset() { reset(seed_); }      // 並びのはじめにもどす
  void reset(int seed);               // 種をかえて、その並びのはじめから
  float range(float lo, float hi);    // lo 以上 hi 未満の小数
  int integer(int lo, int hi);        // lo 以上 hi 以下の整数
  bool chance(float p);               // 確率 p（0〜1）で true

 private:
  std::uint32_t next();
  float next01() { return float(next() >> 8) / float(1 << 24); }
  int seed_ = 0;
  std::uint32_t state_ = 1;
};

// ゲーム画面の大きさ（ピクセル）。プロジェクトの設定で変えられる（はじめは 480 × 360）。書きかえないこと
namespace Screen {
extern int WIDTH;
extern int HEIGHT;
}  // namespace Screen

namespace Debug {
// コンソールに出す。数は Debug::log(score) のようにそのまま渡せる
void log(const std::string& s);
inline void log(const char* s) { log(std::string(s)); }
// true にすると、ゲーム画面の右上に FPS・オブジェクトの数・スクリプトと物理にかかった時間を出す（ゲームタブの「Stat」と同じ）
bool show_stats();
void set_show_stats(bool on);
inline void log(int v) { log(std::to_string(v)); }
inline void log(float v) { log(std::to_string(v)); }
inline void log(double v) { log(std::to_string(v)); }
inline void log(bool v) { log(std::string(v ? "true" : "false")); }
inline void log(Vector2 v) { log(v.to_string()); }
inline void log(Vector3 v) { log(v.to_string()); }
// 線・箱の枠・文字をかく（ワールドの位置。2D では z を使わない）。seconds 秒のあいだ残る（0 ならこのフレームだけ）。いちばん手前にかく
void draw_line(Vector3 from, Vector3 to, Color color = YELLOW, float seconds = 0);
void draw_box(Vector3 center, Vector3 size, Color color = YELLOW, float seconds = 0);  // center が真ん中、size が大きさ（2D は四角）
void draw_text(Vector3 position, const std::string& text, Color color = YELLOW, float seconds = 0);  // position が文字の上の真ん中
}  // namespace Debug

// ---- Tween（値を秒数をかけてなめらかに変える） ----

// 変わり方。Out は終わりがゆっくり、In ははじめがゆっくり、Back は少し行きすぎる、Bounce ははねる、Elastic はばねのようにゆれる
enum class Ease { Linear, InQuad, OutQuad, InOutQuad, InCubic, OutCubic, InOutCubic, InBack, OutBack, OutBounce, OutElastic };

// Tween::move などが返す。続けて .delay(0.5f).loop() のように書ける
class TweenHandle {
 public:
  int id = 0;
  TweenHandle delay(float seconds) const;                    // seconds 秒待ってから動き始める
  TweenHandle loop(int count = -1, bool yoyo = false) const;  // 全部で count 回（-1 でずっと）。yoyo なら行って戻る
  TweenHandle on_complete(std::function<void()> fn) const;   // 終わったときに呼ぶ
  void cancel() const;                                       // そこで止める（値はそのまま）
  bool is_active() const;                                    // まだ動いて（待って）いるか
};

namespace Tween {
// 位置（transform().position）を to まで seconds 秒で動かす。同じオブジェクトの move をもう一度呼ぶと前のものは止まる
TweenHandle move(GameObject* obj, Vector3 to, float seconds, Ease ease = Ease::OutQuad);
TweenHandle rotate(GameObject* obj, float to, float seconds, Ease ease = Ease::OutQuad);   // transform().rotation（度）
TweenHandle scale(GameObject* obj, Vector3 to, float seconds, Ease ease = Ease::OutQuad);  // transform().scale
TweenHandle color(GameObject* obj, Color to, float seconds, Ease ease = Ease::OutQuad);    // Shape・Sprite・Label の色
// from から to まで変わる数を、毎フレーム set に渡す（呼んだスクリプトのオブジェクトが消えたら止まる）
TweenHandle value(float from, float to, float seconds, std::function<void(float)> set, Ease ease = Ease::OutQuad);
void cancel(GameObject* obj);     // obj の Tween を全部止める
float evaluate(Ease ease, float t);  // t（0〜1）を ease で変えた値
}  // namespace Tween

// 起きたことを、登録した相手に知らせる（UE のイベント ディスパッチャー）。Event<int> damaged; のようにメンバーにして、
// 知りたい側が player->damaged.add(this, &Hud::on_damaged)（ラムダなら add(this, [this](int hp) { … })）、
// 起きた側が damaged.invoke(5) で全員を呼ぶ。add の最初の owner（ふつうは this）のオブジェクトが destroy されたら、自動で外れる
template <class... Args>
class Event {
 public:
  using Handler = std::function<void(Args...)>;
  // 呼ばれる関数を足す。戻り値は番号（remove で外す）
  int add(Component* owner, Handler fn) {
    if (!fn) return 0;
    entries_.push_back(Entry{++next_, owner, std::move(fn), false});
    return next_;
  }
  int add(Handler fn) { return add(nullptr, std::move(fn)); }  // 持ち主なし（自分で remove するまで残る）
  template <class T> int add(T* owner, void (T::*method)(Args...)) {
    return add(owner, Handler([owner, method](Args... a) { (owner->*method)(a...); }));
  }
  void remove(int id) {  // add の番号で外す（なければ何もしない）
    for (auto& e : entries_) if (e.id == id) e.removed = true;
    tidy();
  }
  void remove_all(Component* owner) {  // owner が足したものを全部外す
    for (auto& e : entries_) if (e.owner == owner) e.removed = true;
    tidy();
  }
  void clear() {
    for (auto& e : entries_) e.removed = true;
    tidy();
  }
  int count() const {  // いま呼ばれる関数の数（destroy されたものの分は数えない）
    int n = 0;
    for (auto& e : entries_) if (!dead(e)) n++;
    return n;
  }
  // 足した順に呼ぶ。呼んでいる途中で足したものは次の invoke から、外したものはもう呼ばない
  void invoke(Args... args) {
    depth_++;
    size_t n = entries_.size();
    for (size_t i = 0; i < n; i++) {
      if (dead(entries_[i])) continue;
      Handler fn = entries_[i].fn;  // 呼んでいる間に add されても大丈夫なように写す
      fn(args...);
    }
    depth_--;
    tidy();
  }

 private:
  struct Entry {
    int id;
    Component* owner;
    Handler fn;
    bool removed;
  };
  static bool dead(const Entry& e) { return e.removed || (e.owner && e.owner->game_object().is_destroyed()); }
  void tidy() {
    if (depth_ == 0) entries_.erase(std::remove_if(entries_.begin(), entries_.end(), [](const Entry& e) { return dead(e); }), entries_.end());
  }
  std::vector<Entry> entries_;
  int next_ = 0;
  int depth_ = 0;
};

// ---- スクリプトの登録（エンジンが使う部分。ふつうは読まなくてよい） ----

namespace gd {
struct FieldInfo {
  const char* name;
  const char* type;
  std::string (*get)(Behaviour*);
  void (*set)(Behaviour*, const std::string&);
};
std::string format_value(float v);
std::string format_value(int v);
std::string format_value(bool v);
std::string format_value(const std::string& v);
std::string format_value(Color v);
std::string format_value(Vector2 v);
std::string format_value(Vector3 v);
void parse_value(const std::string& s, float& v);
void parse_value(const std::string& s, int& v);
void parse_value(const std::string& s, bool& v);
void parse_value(const std::string& s, std::string& v);
void parse_value(const std::string& s, Color& v);
void parse_value(const std::string& s, Vector2& v);
void parse_value(const std::string& s, Vector3& v);
template <class V> constexpr const char* type_name();
template <> constexpr const char* type_name<float>() { return "float"; }
template <> constexpr const char* type_name<int>() { return "int"; }
template <> constexpr const char* type_name<bool>() { return "bool"; }
template <> constexpr const char* type_name<std::string>() { return "string"; }
template <> constexpr const char* type_name<Color>() { return "Color"; }
template <> constexpr const char* type_name<Vector2>() { return "Vector2"; }
template <> constexpr const char* type_name<Vector3>() { return "Vector3"; }

template <class T, class V, V T::*M> FieldInfo make_field(const char* name) {
  return FieldInfo{name, type_name<V>(),
                   [](Behaviour* b) { return format_value(static_cast<T*>(b)->*M); },
                   [](Behaviour* b, const std::string& s) { parse_value(s, static_cast<T*>(b)->*M); }};
}
struct Registrar {
  Registrar(const char* name, Behaviour* (*make)(), std::vector<FieldInfo> fields);
};
}  // namespace gd

#define GD_PARENS ()
#define GD_EXPAND(...) GD_EXPAND3(GD_EXPAND3(GD_EXPAND3(GD_EXPAND3(__VA_ARGS__))))
#define GD_EXPAND3(...) GD_EXPAND2(GD_EXPAND2(GD_EXPAND2(GD_EXPAND2(__VA_ARGS__))))
#define GD_EXPAND2(...) GD_EXPAND1(GD_EXPAND1(GD_EXPAND1(GD_EXPAND1(__VA_ARGS__))))
#define GD_EXPAND1(...) __VA_ARGS__
#define GD_FOR_EACH(m, T, ...) __VA_OPT__(GD_EXPAND(GD_FOR_EACH_HELPER(m, T, __VA_ARGS__)))
#define GD_FOR_EACH_HELPER(m, T, a, ...) m(T, a) __VA_OPT__(GD_FOR_EACH_AGAIN GD_PARENS(m, T, __VA_ARGS__))
#define GD_FOR_EACH_AGAIN() GD_FOR_EACH_HELPER
#define GD_FIELD(T, f) ::gd::make_field<T, decltype(T::f), &T::f>(#f),

// REGISTER_SCRIPT(クラス名, インスペクターに出すフィールド...)
// フィールドは public で、型は float・int・bool・std::string・Color・Vector2・Vector3 のどれか
#define REGISTER_SCRIPT(T, ...)                                                                 \
  static ::gd::Registrar gd_registrar_##T(#T, []() -> ::Behaviour* { return new T(); }, \
                                           std::vector<::gd::FieldInfo>{GD_FOR_EACH(GD_FIELD, T, __VA_ARGS__)})
