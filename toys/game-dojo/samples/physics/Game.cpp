// ゲームの進行: 葉っぱ（drag でふわふわ落ちる）を降らせる・スコア・
// プレイヤーが Kill Z（シーンの設定）より下に落ちて消えたら、出しなおして画面を揺らす（Camera::shake）・C キーでデバッグ表示
#include "engine.h"

class Game : public Behaviour {
 public:
  float leaf_every = 0.7f;

  static inline int score = 0;
  static inline bool show_debug = false;
  static inline std::string state;

  void start() override {
    score = 0;
    show_debug = false;
    state.clear();
    GameObject* s = find("Score");
    GameObject* st = find("State");
    score_label_ = s ? s->get_component<Label>() : nullptr;
    state_label_ = st ? st->get_component<Label>() : nullptr;
    set_timer(leaf_every, [this] { drop_leaf(); }, true);
  }

  void update() override {
    if (Input::get_key_down(Key::C)) show_debug = !show_debug;
    if (!find("Player")) {
      // Kill Z で消えた: 出しなおして、画面を揺らす
      instantiate("Player", Vector2(60, 280));
      Camera::shake(10, 0.5f);
      Audio::play(Sound::Explode);
      score = std::max(0, score - 3);
    }
    if (score_label_) score_label_->text = "葉っぱ " + std::to_string(score);
    if (state_label_)
      state_label_->text = state + (Physics::gravity_scale() < 1 ? "・低重力" : "") + (show_debug ? "（デバッグ表示中）" : "");
  }

 private:
  Label* score_label_ = nullptr;
  Label* state_label_ = nullptr;

  void drop_leaf() {
    GameObject* leaf = instantiate("Leaf", Vector2(Rand::range(20, 460), -10));
    leaf->get_component<Rigidbody>()->velocity.x = Rand::range(-60, 60);  // 横の速さも drag でだんだん落ちる
  }
};
REGISTER_SCRIPT(Game, leaf_every);
