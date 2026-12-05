#pragma once

#include "math_ik.hpp"

#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace khl {

enum class EventKind : int {
    Faceoff = 0,
    Pass = 1,
    ShotOnGoal = 2,
    Save = 3,
    Goal = 4,
    ShotWide = 5,
    Post = 6,
    Hit = 7,
    Penalty = 8,
    Freeze = 9,
    Icing = 10,
    Offside = 11,
    Takeaway = 12
};

struct RinkEvent {
    EventKind kind = EventKind::Faceoff;
    int side = 0;
    int actor_idx = -1;
    int target_idx = -1;
    int assist1_idx = -1;
    int assist2_idx = -1;
    float x = 30.0f;
    float y = 15.0f;
    float xg = 0.0f;
    float game_clock = 0.0f;
    std::string detail;
};

struct AgentState {
    std::string id;
    int side = 0;        // 0 = home (attacks +x), 1 = away (attacks -x)
    int role = 0;        // 0=C, 1=LW, 2=RW, 3=LD, 4=RD, 5=G
    bool goalie = false;
    bool active = true;  // false when serving penalty / pulled goalie / 3v3 bench

    float x = 30.0f;
    float y = 15.0f;
    float vx = 0.0f;
    float vy = 0.0f;
    float heading = 0.0f;

    // Skills 1..99
    float sk_skating = 75.0f;
    float sk_shooting = 75.0f;
    float sk_passing = 75.0f;
    float sk_hands = 75.0f;
    float sk_checking = 75.0f;
    float sk_defense = 75.0f;
    float sk_reflex = 78.0f;

    float top_speed = 8.4f;
    float accel = 6.6f;
    float stamina = 1.0f;
    float stun_timer = 0.0f;
    float action_timer = 0.0f;
    int action_kind = 0; // 0=none, 1=pass, 2=wrist, 3=slap, 4=poke, 5=hit, 6=save_butterfly, 7=celebrate
    float deke_timer = 0.0f;
    float deke_dir = 1.0f;
};

struct PuckState {
    float x = 30.0f;
    float y = 15.0f;
    float z = 0.0f;
    float vx = 0.0f;
    float vy = 0.0f;
    float vz = 0.0f;
    int carrier = -1;        // 0..11 or -1 when loose/in-flight
    int last_touch_side = -1;
    int last_players[2][3] = {{-1, -1, -1}, {-1, -1, -1}}; // touch history for assists
    int no_touch_idx = -1;
    float no_touch_timer = 0.0f;
    bool in_shot = false;
    int shooter_idx = -1;
    float shot_xg = 0.06f;
    bool in_net = false;
    int net_side = -1;
};

struct HumanInput {
    int side = -1; // -1 = AI vs AI
    int controlled_idx = 0;
    float move_x = 0.0f;
    float move_y = 0.0f;
    bool sprint = false;
    bool pass_pressed = false;
    bool wrist_pressed = false;
    bool slap_pressed = false;
    bool deke_pressed = false;
};

class RinkCore {
public:
    static constexpr float kLength = 60.0f;
    static constexpr float kWidth = 30.0f;
    static constexpr float kCornerRadius = 8.5f;
    static constexpr float kGoalLine = 4.0f;
    static constexpr float kBlueLine = 22.86f;
    static constexpr float kPostHalf = 0.915f;
    static constexpr float kCrossbar = 1.22f;

    RinkCore();

    void setup_match(uint32_t seed, bool three_on_three, bool shootout_mode);
    void set_ends_flipped(bool flipped) { ends_flipped_ = flipped; }
    void set_agent_skills(
        int idx, const std::string& id, int role,
        float skating, float shooting, float passing,
        float hands, float checking, float defense, float reflex
    );
    void set_team_tactics(int side, int forecheck, int attack_style, bool pull_goalie);
    void set_strength(int home_skaters, int away_skaters);
    void set_human_control(const HumanInput& input);

    void trigger_faceoff(float dot_x, float dot_y, int reason);
    void start_shootout_attempt(int attacking_side, int shooter_idx);

    void step(float dt);

    // Writes a compact float snapshot for GDScript:
    // Header [0..15]:
    //   0: tau (presentation clock), 1: game_clock, 2: stop_phase (0=play,1=whistle,2=set,3=drop,4=goal_celly),
    //   5: puck.x, 6: puck.y, 7: puck.z, 8: puck.vx, 9: puck.vy, 10: carrier_idx,
    //   11: home_score, 12: away_score, 13: home_shots, 14: away_shots, 15: controlled_idx
    // Followed by 12 * 10 floats (120 floats) per agent:
    //   x, y, vx, vy, heading, active(0/1), role, action_kind, action_timer, stamina
    void write_snapshot(std::vector<float>& out) const;

    std::vector<RinkEvent> pop_events();

    const std::array<AgentState, 12>& agents() const { return agents_; }
    const PuckState& puck() const { return puck_; }
    int home_score() const { return score_[0]; }
    int away_score() const { return score_[1]; }
    int home_shots() const { return shots_[0]; }
    int away_shots() const { return shots_[1]; }
    float game_clock() const { return game_clock_; }
    int stop_phase() const { return stop_phase_; }

private:
    uint32_t rng_state_ = 123456789u;
    float rand01();
    float rand_signed();

    void record_touch(int agent_idx);
    void update_active_mask();
    void place_for_faceoff();
    void step_stoppage(float dt);
    void step_play(float dt);
    void step_puck_substeps(float dt);
    void clamp_inside_boards(float& x, float& y, float& vx, float& vy, float margin, float bounce);
    void execute_pass(int from_idx, int to_idx);
    void execute_shot(int shooter_idx, bool slap);
    void execute_poke_or_hit(int defender_idx, bool body_check);
    int best_pass_target(int carrier_idx) const;
    int nearest_skater_to_puck(int side, bool include_goalie = false) const;

    std::array<AgentState, 12> agents_{};
    PuckState puck_{};
    HumanInput human_{};

    bool three_on_three_ = false;
    bool shootout_mode_ = false;
    bool ends_flipped_ = false;
    int shootout_side_ = 0;
    int shootout_shooter_ = 0;

    int strength_[2] = {5, 5};
    int forecheck_[2] = {1, 1};
    int attack_style_[2] = {1, 1};
    bool pull_goalie_[2] = {false, false};

    float tau_ = 0.0f;
    float game_clock_ = 0.0f;
    int stop_phase_ = 2; // 0=live, 1=whistle/gather, 2=faceoff_set, 3=drop, 4=goal_celebrate
    float stop_timer_ = 1.1f;
    float dot_x_ = 30.0f;
    float dot_y_ = 15.0f;
    float decision_cd_ = 0.0f;
    int zone_state_ = 0; // -1 home zone, 0 neutral, +1 away zone (for offside tracking)

    int score_[2] = {0, 0};
    int shots_[2] = {0, 0};

    std::vector<RinkEvent> events_;
};

} // namespace khl
