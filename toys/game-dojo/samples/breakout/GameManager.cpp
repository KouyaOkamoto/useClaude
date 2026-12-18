// ゲームの進み具合: ブロックを並べる・スコアと残りの数・メッセージ
// Brick.cpp と Ball.cpp がこのクラスを使うので、Project の Scripts ではこのファイルを先に置く（上から順に #include される）
#include "engine.h"

class GameManager : public Behaviour {
 public:
  int rows = 5;
  int cols = 8;
  int lives = 3;

  void start() override {
    if (GameObject* o = find("Score")) score_label = o->get_component<Label>();
    if (GameObject* o = find("Message")) message = o->get_component<Label>();
    const Color colors[] = {RED, ORANGE, YELLOW, GREEN, SKYBLUE, PURPLE};
    // プレハブ「Brick」を並べる
    for (int r = 0; r < rows; r++) {
      for (int c = 0; c < cols; c++) {
        GameObject* brick = instantiate("Brick", Vector2{44.0f + c * 56, 48.0f + r * 24});
        brick->get_component<Shape>()->color = colors[r % 6];
        bricks++;
      }
    }
    refresh();
  }

  // Brick から呼ばれる
  void add_score(int points) {
    score += points;
    bricks--;
    refresh();
    if (bricks == 0) {
      say("クリア！");
      Audio::play(Sound::Select);
      if (GameObject* ball = find_with_tag("Ball")) ball->set_active(false);
    }
  }

  // Ball から呼ばれる。まだ続けられるなら true
  bool lose_life() {
    lives--;
    refresh();
    if (lives > 0) return true;
    say("ゲームオーバー");
    Audio::play(Sound::Explode);
    return false;
  }

  void say(const std::string& text) {
    if (message) message->text = text;
  }

 private:
  int score = 0;
  int bricks = 0;
  Label* score_label = nullptr;
  Label* message = nullptr;

  void refresh() {
    if (score_label) score_label->text = "スコア " + std::to_string(score) + "    のこり " + std::to_string(lives);
  }
};
REGISTER_SCRIPT(GameManager, rows, cols, lives);
