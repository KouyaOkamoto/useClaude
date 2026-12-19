// ゲーム全体の記録（どこまでクリアしたか）を持つ。dont_destroy_on_load で、シーンを切りかえても消えない。
// 再生中にヒエラルキーの「DontDestroyOnLoad」から選ぶと、cleared や unlockAll をインスペクターで変えて試せる（デバッグ用）。
// クリアの記録は Save にも書くので、再生を止めても残る（エディタの Project →「Save」で見たり消したりできる）
#include "engine.h"

class GameManager : public Behaviour {
 public:
  int cleared = 0;          // クリアしたいちばん先のステージ（0 ならまだどこも）
  bool unlockAll = false;  // デバッグ用: true なら全部のステージを選べる

  void start() override {
    // ステージセレクトに戻るたびに、このシーンの GameManager がもう 1 つ作られる。
    // 前から残っているものがあれば、新しいほう（こちら）を消す
    for (GameObject* o : find_all_with_tag("GameManager")) {
      if (o != &game_object() && o->get_component<GameManager>()->kept) {
        destroy(&game_object());
        return;
      }
    }
    kept = true;
    dont_destroy_on_load(&game_object());
    cleared = Save::get_int("cleared");
  }

  bool is_unlocked(int stage) const { return unlockAll || stage <= cleared + 1; }

  void clear(int stage) {
    if (stage <= cleared) return;
    cleared = stage;
    Save::set_int("cleared", cleared);
  }

  // どのシーンからでも呼べるように。ステージのシーンを直接再生したときは nullptr
  static GameManager* get() {
    GameObject* o = find_with_tag("GameManager");
    return o ? o->get_component<GameManager>() : nullptr;
  }

 private:
  bool kept = false;
};
REGISTER_SCRIPT(GameManager, cleared, unlockAll);
