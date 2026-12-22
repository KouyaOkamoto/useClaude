// ルール（Game Mode の「ルール」のプレハブに付いている）。どのシーンにも置いていないのに、シーンが始まると自動で 1 つ作られる。
// 取ったコインとやりなおしの回数を数えて、プレイヤーが落ちたら出しなおす
#include "engine.h"

class Rules : public Behaviour {
 public:
  float wait = 0.6f;  // 落ちてから出しなおすまでの秒数
  int total = 4;      // コインの数

  // 部屋が変わっても残す。次の部屋では、残っているこれがそのまま使われる（2 つにはならない）
  void start() override { dont_destroy_on_load(&game_object()); }

  void update() override {
    // プレイヤーは Kill Z（シーンの設定）で消える。いなくなったら、少し待って PlayerStart から出しなおす
    if (!GameMode::player() && !waiting) {
      waiting = true;
      misses++;
      Audio::play(Sound::Hit);
      set_timer(wait, [this] {
        waiting = false;
        GameMode::respawn();
      });
    }
    int n = int(taken.size());
    std::string text = n >= total ? "ぜんぶ集めた！" : "コイン " + std::to_string(n) + " / " + std::to_string(total);
    get_component<Label>()->text = text + "　やりなおし " + std::to_string(misses);
  }

  bool is_taken(const std::string& coin) const { return std::find(taken.begin(), taken.end(), coin) != taken.end(); }
  void take(const std::string& coin) { taken.push_back(coin); }

  // どのスクリプトからでも Rules::get() で使える
  static Rules* get() { return GameMode::current() ? GameMode::current()->get_component<Rules>() : nullptr; }

 private:
  std::vector<std::string> taken;  // 取ったコイン（部屋を出入りしても、また出てこないように）
  int misses = 0;
  bool waiting = false;
};
REGISTER_SCRIPT(Rules, wait, total);
