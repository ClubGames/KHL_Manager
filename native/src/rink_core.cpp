#include "rink_core.hpp"

#include <algorithm>
#include <cmath>

namespace khl {

namespace {
constexpr float kPi = 3.14159265358979323846f;

inline float clampf(float v, float lo, float hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

inline float wrap_angle(float a) {
    while (a > kPi) a -= 2.0f * kPi;
    while (a < -kPi) a += 2.0f * kPi;
    return a;
}

inline float angle_lerp(float a, float b, float t) {
    return wrap_angle(a + wrap_angle(b - a) * clampf(t, 0.0f, 1.0f));
}

// Nearest faceoff dot in neutral/defensive zone
void nearest_dot(float x, float y, int zone_hint, float& ox, float& oy) {
    if (zone_hint == 0) {
        ox = 30.0f;
        oy = 15.0f;
        return;
    }
    const float dots_x[4] = {10.0f, 20.0f, 40.0f, 50.0f};
    const float dots_y[2] = {8.0f, 22.0f};
    float best = 1e9f;
    ox = 30.0f;
    oy = 15.0f;
    for (float dx : dots_x) {
        if (zone_hint < 0 && dx > 25.0f) continue;
        if (zone_hint > 0 && dx < 35.0f) continue;
        for (float dy : dots_y) {
            const float d = (x - dx) * (x - dx) + (y - dy) * (y - dy);
            if (d < best) {
                best = d;
                ox = dx;
                oy = dy;
            }
        }
    }
}
} // namespace

RinkCore::RinkCore() {
    setup_match(202627u, false, false);
}

float RinkCore::rand01() {
    rng_state_ = rng_state_ * 1664525u + 1013904223u;
    return static_cast<float>(rng_state_ >> 8) * (1.0f / 16777216.0f);
}

float RinkCore::rand_signed() {
    return rand01() * 2.0f - 1.0f;
}

void RinkCore::setup_match(uint32_t seed, bool three_on_three, bool shootout_mode) {
    rng_state_ = seed ? seed : 1u;
    three_on_three_ = three_on_three;
    shootout_mode_ = shootout_mode;
    tau_ = 0.0f;
    game_clock_ = 0.0f;
    score_[0] = 0;
    score_[1] = 0;
    shots_[0] = 0;
    shots_[1] = 0;
    strength_[0] = three_on_three ? 3 : 5;
    strength_[1] = three_on_three ? 3 : 5;
    pull_goalie_[0] = false;
    pull_goalie_[1] = false;
    events_.clear();

    for (int i = 0; i < 12; ++i) {
        AgentState& a = agents_[i];
        a.side = i < 6 ? 0 : 1;
        a.role = i % 6;
        a.goalie = (a.role == 5);
        a.id = (a.side == 0 ? "h" : "a") + std::to_string(a.role);
        a.stamina = 1.0f;
        a.stun_timer = 0.0f;
        a.action_timer = 0.0f;
        a.action_kind = 0;
        a.deke_timer = 0.0f;
        set_agent_skills(i, a.id, a.role, 76.0f, 75.0f, 75.0f, 75.0f, 74.0f, 75.0f, 79.0f);
    }

    if (shootout_mode_) {
        start_shootout_attempt(0, 0);
    } else {
        trigger_faceoff(30.0f, 15.0f, 0);
    }
}

void RinkCore::set_agent_skills(
    int idx, const std::string& id, int role,
    float skating, float shooting, float passing,
    float hands, float checking, float defense, float reflex
) {
    if (idx < 0 || idx >= 12) return;
    AgentState& a = agents_[idx];
    a.id = id;
    a.role = clampf(static_cast<float>(role), 0.0f, 5.0f);
    a.goalie = (a.role == 5);
    a.sk_skating = clampf(skating, 40.0f, 99.0f);
    a.sk_shooting = clampf(shooting, 40.0f, 99.0f);
    a.sk_passing = clampf(passing, 40.0f, 99.0f);
    a.sk_hands = clampf(hands, 40.0f, 99.0f);
    a.sk_checking = clampf(checking, 40.0f, 99.0f);
    a.sk_defense = clampf(defense, 40.0f, 99.0f);
    a.sk_reflex = clampf(reflex, 40.0f, 99.0f);

    if (a.goalie) {
        a.top_speed = 5.2f + (a.sk_reflex - 70.0f) * 0.04f;
        a.accel = 9.5f + (a.sk_reflex - 70.0f) * 0.08f;
    } else {
        a.top_speed = 7.4f + (a.sk_skating - 60.0f) * 0.055f;
        a.accel = 5.6f + (a.sk_skating - 60.0f) * 0.065f;
    }
}

void RinkCore::set_team_tactics(int side, int forecheck, int attack_style, bool pull_goalie) {
    if (side < 0 || side > 1) return;
    forecheck_[side] = std::clamp(forecheck, 0, 2);
    attack_style_[side] = std::clamp(attack_style, 0, 2);
    pull_goalie_[side] = pull_goalie;
    update_active_mask();
}

void RinkCore::set_strength(int home_skaters, int away_skaters) {
    if (shootout_mode_) return;
    strength_[0] = std::clamp(home_skaters, 3, 6);
    strength_[1] = std::clamp(away_skaters, 3, 6);
    update_active_mask();
}

void RinkCore::set_human_control(const HumanInput& input) {
    human_ = input;
    if (human_.side >= 0 && human_.side <= 1) {
        const int base = human_.side * 6;
        if (human_.controlled_idx < base || human_.controlled_idx >= base + 5 || !agents_[human_.controlled_idx].active) {
            human_.controlled_idx = nearest_skater_to_puck(human_.side, false);
        }
    }
}

void RinkCore::update_active_mask() {
    if (shootout_mode_) return;
    for (int side = 0; side < 2; ++side) {
        const int base = side * 6;
        const int sk = three_on_three_ ? 3 : strength_[side];
        // Roles: 0=C, 1=LW, 2=RW, 3=LD, 4=RD, 5=G
        agents_[base + 0].active = true;                    // C always on ice
        agents_[base + 3].active = true;                    // LD always on ice
        agents_[base + 1].active = (sk >= 3);               // LW (in 3v3: C, LW, LD)
        agents_[base + 4].active = (sk >= 4);               // RD (in 4v4 / PK box)
        agents_[base + 2].active = (sk >= 5);               // RW (in 5v5)
        agents_[base + 5].active = !pull_goalie_[side];     // Goalie unless pulled
        if (pull_goalie_[side]) {
            agents_[base + 5].x = side == 0 ? 24.0f : 36.0f;
            agents_[base + 5].y = 0.6f;
            agents_[base + 5].vx = 0.0f;
            agents_[base + 5].vy = 0.0f;
        }
    }
}

void RinkCore::trigger_faceoff(float dot_x, float dot_y, int reason) {
    shootout_mode_ = false;
    dot_x_ = clampf(dot_x, 8.0f, 52.0f);
    dot_y_ = clampf(dot_y, 6.0f, 24.0f);
    puck_ = PuckState{};
    puck_.x = dot_x_;
    puck_.y = dot_y_;
    puck_.z = 0.0f;
    stop_phase_ = 2; // set on faceoff circle
    stop_timer_ = 1.15f;
    update_active_mask();
    place_for_faceoff();

    RinkEvent ev;
    ev.kind = EventKind::Faceoff;
    ev.side = reason;
    ev.x = dot_x_;
    ev.y = dot_y_;
    ev.game_clock = game_clock_;
    events_.push_back(ev);
}

void RinkCore::start_shootout_attempt(int attacking_side, int shooter_idx) {
    shootout_mode_ = true;
    shootout_side_ = attacking_side == 1 ? 1 : 0;
    const int base = shootout_side_ * 6;
    shootout_shooter_ = (shooter_idx >= base && shooter_idx < base + 5) ? shooter_idx : base;

    for (int i = 0; i < 12; ++i) {
        agents_[i].active = false;
        agents_[i].vx = 0.0f;
        agents_[i].vy = 0.0f;
        agents_[i].action_kind = 0;
        agents_[i].action_timer = 0.0f;
        agents_[i].x = i < 6 ? 24.0f : 36.0f;
        agents_[i].y = 0.5f;
    }

    AgentState& shooter = agents_[shootout_shooter_];
    shooter.active = true;
    shooter.x = 30.0f;
    shooter.y = 15.0f;
    shooter.heading = shootout_side_ == 0 ? 0.0f : kPi;

    const int goalie_idx = (1 - shootout_side_) * 6 + 5;
    AgentState& goalie = agents_[goalie_idx];
    goalie.active = true;
    goalie.x = shootout_side_ == 0 ? (kLength - kGoalLine - 1.1f) : (kGoalLine + 1.1f);
    goalie.y = 15.0f;
    goalie.heading = shootout_side_ == 0 ? kPi : 0.0f;

    puck_ = PuckState{};
    puck_.carrier = shootout_shooter_;
    puck_.x = shooter.x + (shootout_side_ == 0 ? 0.9f : -0.9f);
    puck_.y = shooter.y;
    record_touch(shootout_shooter_);

    stop_phase_ = 0;
    stop_timer_ = 0.0f;
}

void RinkCore::place_for_faceoff() {
    for (int side = 0; side < 2; ++side) {
        const float dir = side == 0 ? 1.0f : -1.0f;
        const int base = side * 6;
        // Center
        agents_[base + 0].x = dot_x_ - dir * 0.95f;
        agents_[base + 0].y = dot_y_;
        agents_[base + 0].heading = side == 0 ? 0.0f : kPi;
        // LW / RW on circle rim
        agents_[base + 1].x = dot_x_ - dir * 2.2f;
        agents_[base + 1].y = clampf(dot_y_ - 4.6f, 2.0f, 28.0f);
        agents_[base + 1].heading = side == 0 ? 0.0f : kPi;

        agents_[base + 2].x = dot_x_ - dir * 2.2f;
        agents_[base + 2].y = clampf(dot_y_ + 4.6f, 2.0f, 28.0f);
        agents_[base + 2].heading = side == 0 ? 0.0f : kPi;
        // LD / RD behind
        agents_[base + 3].x = clampf(dot_x_ - dir * 6.8f, 5.5f, 54.5f);
        agents_[base + 3].y = clampf(dot_y_ - 3.8f, 3.0f, 27.0f);
        agents_[base + 3].heading = side == 0 ? 0.0f : kPi;

        agents_[base + 4].x = clampf(dot_x_ - dir * 6.8f, 5.5f, 54.5f);
        agents_[base + 4].y = clampf(dot_y_ + 3.8f, 3.0f, 27.0f);
        agents_[base + 4].heading = side == 0 ? 0.0f : kPi;

        // Goalie in crease
        if (agents_[base + 5].active) {
            agents_[base + 5].x = side == 0 ? (kGoalLine + 0.95f) : (kLength - kGoalLine - 0.95f);
            agents_[base + 5].y = 15.0f;
            agents_[base + 5].heading = side == 0 ? 0.0f : kPi;
        }
        for (int r = 0; r < 6; ++r) {
            agents_[base + r].vx = 0.0f;
            agents_[base + r].vy = 0.0f;
            agents_[base + r].action_kind = 0;
            agents_[base + r].action_timer = 0.0f;
        }
    }
    if (human_.side >= 0 && human_.side <= 1) {
        human_.controlled_idx = human_.side * 6 + 0;
    }
}

void RinkCore::record_touch(int agent_idx) {
    if (agent_idx < 0 || agent_idx >= 12) return;
    const int s = agents_[agent_idx].side;
    puck_.last_touch_side = s;
    auto& h = puck_.last_players[s];
    if (h[0] == agent_idx) return;
    h[2] = h[1];
    h[1] = h[0];
    h[0] = agent_idx;
}

int RinkCore::nearest_skater_to_puck(int side, bool include_goalie) const {
    const int base = side * 6;
    const int limit = include_goalie ? 6 : 5;
    int best = base;
    float best_d = 1e9f;
    for (int r = 0; r < limit; ++r) {
        const AgentState& a = agents_[base + r];
        if (!a.active) continue;
        const float d = (a.x - puck_.x) * (a.x - puck_.x) + (a.y - puck_.y) * (a.y - puck_.y);
        if (d < best_d) {
            best_d = d;
            best = base + r;
        }
    }
    return best;
}

int RinkCore::best_pass_target(int carrier_idx) const {
    const AgentState& me = agents_[carrier_idx];
    const int base = me.side * 6;
    const float attack_dir = me.side == 0 ? 1.0f : -1.0f;
    int best = -1;
    float best_score = -1e9f;

    for (int r = 0; r < 5; ++r) {
        const int idx = base + r;
        if (idx == carrier_idx || !agents_[idx].active || agents_[idx].stun_timer > 0.0f) continue;
        const AgentState& tm = agents_[idx];
        const float dx = tm.x - me.x;
        const float dy = tm.y - me.y;
        const float dist = std::hypot(dx, dy);
        if (dist < 3.0f || dist > 26.0f) continue;

        // Check lane clearance from opponents
        float min_lane_gap = 99.0f;
        const int opp_base = (1 - me.side) * 6;
        for (int orole = 0; orole < 5; ++orole) {
            const AgentState& opp = agents_[opp_base + orole];
            if (!opp.active) continue;
            const float g = segment_distance({me.x, 0.0f, me.y}, {tm.x, 0.0f, tm.y}, {opp.x, 0.0f, opp.y}, {opp.x, 0.0f, opp.y});
            min_lane_gap = std::min(min_lane_gap, g);
        }
        if (min_lane_gap < 1.15f) continue;

        const float forward_gain = dx * attack_dir;
        const float slot_bonus = 6.0f - std::abs(tm.y - 15.0f) * 0.35f;
        const float score = forward_gain * 0.85f + slot_bonus + min_lane_gap * 1.4f - dist * 0.12f;
        if (score > best_score) {
            best_score = score;
            best = idx;
        }
    }
    return best;
}

void RinkCore::execute_pass(int from_idx, int to_idx) {
    if (from_idx < 0 || to_idx < 0 || from_idx == to_idx) return;
    AgentState& passer = agents_[from_idx];
    const AgentState& target = agents_[to_idx];
    passer.action_kind = 1;
    passer.action_timer = 0.32f;

    const float dist = std::hypot(target.x - passer.x, target.y - passer.y);
    const float pass_speed = clampf(16.5f + (passer.sk_passing - 70.0f) * 0.18f + dist * 0.25f, 15.0f, 27.0f);
    const float flight_t = dist / pass_speed;
    const float aim_x = clampf(target.x + target.vx * flight_t * 0.82f, 1.2f, kLength - 1.2f);
    const float aim_y = clampf(target.y + target.vy * flight_t * 0.82f, 1.2f, kWidth - 1.2f);

    const float dx = aim_x - puck_.x;
    const float dy = aim_y - puck_.y;
    const float len = std::max(0.01f, std::hypot(dx, dy));

    puck_.carrier = -1;
    puck_.in_shot = false;
    puck_.vx = (dx / len) * pass_speed;
    puck_.vy = (dy / len) * pass_speed;
    puck_.vz = dist > 14.0f ? 0.55f : 0.0f;
    puck_.no_touch_idx = from_idx;
    puck_.no_touch_timer = 0.28f;
    passer.heading = std::atan2(dy, dx);

    if (human_.side == passer.side) {
        human_.controlled_idx = to_idx;
    }

    RinkEvent ev;
    ev.kind = EventKind::Pass;
    ev.side = passer.side;
    ev.actor_idx = from_idx;
    ev.target_idx = to_idx;
    ev.x = passer.x;
    ev.y = passer.y;
    ev.game_clock = game_clock_;
    events_.push_back(ev);
}

void RinkCore::execute_shot(int shooter_idx, bool slap) {
    if (shooter_idx < 0 || shooter_idx >= 12) return;
    AgentState& sh = agents_[shooter_idx];
    sh.action_kind = slap ? 3 : 2;
    sh.action_timer = slap ? 0.48f : 0.36f;

    const float goal_x = sh.side == 0 ? (kLength - kGoalLine) : kGoalLine;
    // Pick upper/lower corner with slight skill dispersion
    const float spread = std::max(0.08f, (96.0f - sh.sk_shooting) * 0.012f);
    const float corner_sign = (rand01() < 0.5f ? -1.0f : 1.0f);
    const float aim_y = 15.0f + corner_sign * (0.68f + rand_signed() * spread);
    const float aim_z = clampf(0.28f + rand01() * 0.78f + (slap ? 0.08f : 0.0f), 0.05f, 1.32f);

    const float dx = goal_x - puck_.x;
    const float dy = aim_y - puck_.y;
    const float dist = std::max(0.5f, std::hypot(dx, dy));
    const float speed = (slap ? 34.0f : 27.5f) + (sh.sk_shooting - 70.0f) * 0.24f;

    // xG calculation matching KHL shot quality zones
    const float angle_factor = clampf(std::abs(dx) / dist, 0.15f, 1.0f);
    float xg = clampf(0.34f * std::exp(-dist * 0.105f) * angle_factor * (1.0f + (sh.sk_shooting - 75.0f) * 0.008f), 0.015f, 0.55f);
    if (shootout_mode_) xg = clampf(xg * 1.45f, 0.08f, 0.65f);

    puck_.carrier = -1;
    puck_.in_shot = true;
    puck_.shooter_idx = shooter_idx;
    puck_.shot_xg = xg;
    puck_.vx = (dx / dist) * speed;
    puck_.vy = (dy / dist) * speed;
    const float t_flight = dist / speed;
    puck_.vz = (aim_z - puck_.z) / std::max(0.05f, t_flight) + 0.5f * 9.81f * t_flight;
    puck_.no_touch_idx = shooter_idx;
    puck_.no_touch_timer = 0.35f;
    sh.heading = std::atan2(dy, dx);
}

void RinkCore::execute_poke_or_hit(int defender_idx, bool body_check) {
    if (defender_idx < 0 || defender_idx >= 12) return;
    AgentState& def = agents_[defender_idx];
    def.action_kind = body_check ? 5 : 4;
    def.action_timer = body_check ? 0.42f : 0.28f;

    if (puck_.carrier < 0 || agents_[puck_.carrier].side == def.side) return;
    AgentState& carrier = agents_[puck_.carrier];
    const float dist = std::hypot(carrier.x - def.x, carrier.y - def.y);
    const float reach = body_check ? 1.85f : 2.25f;
    if (dist > reach) return;

    const float skill_edge = ((body_check ? def.sk_checking : def.sk_defense) - carrier.sk_hands) * 0.008f;
    const float chance = clampf((body_check ? 0.52f : 0.44f) + skill_edge, 0.15f, 0.82f);
    if (rand01() < chance) {
        const int victim_idx = puck_.carrier;
        puck_.carrier = -1;
        puck_.no_touch_idx = victim_idx;
        puck_.no_touch_timer = 0.45f;
        puck_.vx = std::cos(def.heading) * 6.5f + rand_signed() * 2.5f;
        puck_.vy = std::sin(def.heading) * 6.5f + rand_signed() * 2.5f;
        if (body_check) {
            carrier.stun_timer = 0.85f;
            carrier.vx = def.vx * 0.55f;
            carrier.vy = def.vy * 0.55f;
            RinkEvent ev;
            ev.kind = EventKind::Hit;
            ev.side = def.side;
            ev.actor_idx = defender_idx;
            ev.target_idx = victim_idx;
            ev.x = carrier.x;
            ev.y = carrier.y;
            ev.game_clock = game_clock_;
            events_.push_back(ev);

            // Occasional KHL 2-min minor penalty on reckless hits
            if (!shootout_mode_ && rand01() < 0.055f) {
                RinkEvent pen;
                pen.kind = EventKind::Penalty;
                pen.side = def.side;
                pen.actor_idx = defender_idx;
                pen.target_idx = victim_idx;
                pen.x = carrier.x;
                pen.y = carrier.y;
                pen.game_clock = game_clock_;
                pen.detail = "Толчок соперника на борт";
                events_.push_back(pen);
            }
        } else {
            RinkEvent ev;
            ev.kind = EventKind::Takeaway;
            ev.side = def.side;
            ev.actor_idx = defender_idx;
            ev.target_idx = victim_idx;
            ev.x = carrier.x;
            ev.y = carrier.y;
            ev.game_clock = game_clock_;
            events_.push_back(ev);
        }
    }
}

void RinkCore::clamp_inside_boards(float& x, float& y, float& vx, float& vy, float margin, float bounce) {
    const float r = kCornerRadius - margin;
    const float min_x = margin, max_x = kLength - margin;
    const float min_y = margin, max_y = kWidth - margin;

    if (x < min_x) { x = min_x; vx = std::abs(vx) * bounce; }
    else if (x > max_x) { x = max_x; vx = -std::abs(vx) * bounce; }

    if (y < min_y) { y = min_y; vy = std::abs(vy) * bounce; }
    else if (y > max_y) { y = max_y; vy = -std::abs(vy) * bounce; }

    const float cx = clampf(x, kCornerRadius, kLength - kCornerRadius);
    const float cy = clampf(y, kCornerRadius, kWidth - kCornerRadius);
    if (cx != x && cy != y) {
        const float dx = x - cx;
        const float dy = y - cy;
        const float d = std::hypot(dx, dy);
        if (d > r && d > 1e-6f) {
            const float nx = dx / d;
            const float ny = dy / d;
            x = cx + nx * r;
            y = cy + ny * r;
            const float vn = vx * nx + vy * ny;
            if (vn > 0.0f) {
                vx -= (1.0f + bounce) * vn * nx;
                vy -= (1.0f + bounce) * vn * ny;
            }
        }
    }
}

void RinkCore::step_stoppage(float dt) {
    stop_timer_ -= dt;
    if (stop_timer_ > 0.0f) {
        if (stop_phase_ == 2 && stop_timer_ < 0.25f) {
            stop_phase_ = 3; // referee drop windup
        }
        return;
    }

    if (stop_phase_ == 4) {
        // After goal celebration -> center ice faceoff
        trigger_faceoff(30.0f, 15.0f, 4);
        return;
    }
    if (stop_phase_ == 1) {
        trigger_faceoff(dot_x_, dot_y_, 1);
        return;
    }

    // Puck dropped! Faceoff win battle between the two centers
    stop_phase_ = 0;
    const AgentState& hc = agents_[0];
    const AgentState& ac = agents_[6];
    const float home_prob = clampf(0.5f + (hc.sk_hands - ac.sk_hands) * 0.006f, 0.28f, 0.72f);
    const int winner_side = rand01() < home_prob ? 0 : 1;
    const int back_idx = winner_side * 6 + 3; // LD behind center
    const int win_center = winner_side * 6 + 0;
    record_touch(win_center);
    if (agents_[back_idx].active) {
        puck_.carrier = back_idx;
        record_touch(back_idx);
        if (human_.side == winner_side) human_.controlled_idx = back_idx;
    } else {
        puck_.carrier = win_center;
    }
}

void RinkCore::step_puck_substeps(float dt) {
    if (puck_.carrier >= 0) {
        const AgentState& c = agents_[puck_.carrier];
        const float blade_reach = 0.88f;
        const float sway = c.deke_timer > 0.0f ? (c.deke_dir * 0.42f) : (std::sin(tau_ * 6.5f) * 0.14f);
        puck_.x = clampf(c.x + std::cos(c.heading) * blade_reach - std::sin(c.heading) * sway, 0.55f, kLength - 0.55f);
        puck_.y = clampf(c.y + std::sin(c.heading) * blade_reach + std::cos(c.heading) * sway, 0.55f, kWidth - 0.55f);
        puck_.z = 0.0f;
        puck_.vx = c.vx;
        puck_.vy = c.vy;
        puck_.vz = 0.0f;
        return;
    }

    constexpr int kSubsteps = 6;
    const float sdt = dt / static_cast<float>(kSubsteps);

    for (int sub = 0; sub < kSubsteps; ++sub) {
        const float prev_x = puck_.x;
        puck_.x += puck_.vx * sdt;
        puck_.y += puck_.vy * sdt;
        puck_.z += puck_.vz * sdt;

        if (puck_.z > 0.0f) {
            puck_.vz -= 9.81f * sdt;
            if (puck_.z <= 0.0f) {
                puck_.z = 0.0f;
                puck_.vz = -puck_.vz * 0.25f;
                if (std::abs(puck_.vz) < 0.4f) puck_.vz = 0.0f;
            }
        } else {
            puck_.z = 0.0f;
            // Ice friction
            const float drag = std::exp(-0.28f * sdt);
            puck_.vx *= drag;
            puck_.vy *= drag;
        }

        // Physical goalie body/pad intersection check on substep (prevents low pucks clipping through moving goalie)
        for (int gside = 0; gside < 2; ++gside) {
            const int gidx = gside * 6 + 5;
            AgentState& g = agents_[gidx];
            if (!g.active) continue;
            if (puck_.no_touch_timer > 0.0f && puck_.no_touch_idx == gidx) continue;

            const float gx_dist = puck_.x - g.x;
            const float gy_dist = puck_.y - g.y;
            const float horiz = std::hypot(gx_dist, gy_dist);
            const float reflex_bonus = (g.sk_reflex - 75.0f) * 0.0045f;
            const float pad_radius = (g.action_kind == 6 ? 0.84f : 0.72f) + reflex_bonus;
            const float goalie_height = g.action_kind == 6 ? 1.18f : 1.52f;

            if (horiz < pad_radius && puck_.z <= goalie_height) {
                const bool was_shot = puck_.in_shot && puck_.shooter_idx >= 0 && agents_[puck_.shooter_idx].side != gside;
                if (was_shot) {
                    shots_[1 - gside]++;
                }
                g.action_kind = 6; // butterfly save
                g.action_timer = 0.65f;

                // Glove freeze vs rebound
                const float freeze_prob = clampf(0.42f + (g.sk_reflex - 75.0f) * 0.01f, 0.25f, 0.72f);
                if (!shootout_mode_ && was_shot && rand01() < freeze_prob) {
                    RinkEvent sv;
                    sv.kind = EventKind::Save;
                    sv.side = gside;
                    sv.actor_idx = gidx;
                    sv.target_idx = puck_.shooter_idx;
                    sv.x = puck_.x;
                    sv.y = puck_.y;
                    sv.xg = puck_.shot_xg;
                    sv.game_clock = game_clock_;
                    events_.push_back(sv);

                    RinkEvent frz;
                    frz.kind = EventKind::Freeze;
                    frz.side = gside;
                    frz.actor_idx = gidx;
                    frz.x = g.x;
                    frz.y = g.y;
                    frz.game_clock = game_clock_;
                    events_.push_back(frz);

                    nearest_dot(g.x, g.y, gside == 0 ? -1 : 1, dot_x_, dot_y_);
                    puck_.vx = 0.0f;
                    puck_.vy = 0.0f;
                    puck_.in_shot = false;
                    stop_phase_ = 1;
                    stop_timer_ = 0.9f;
                    return;
                }

                // Rebound deflection to corner
                puck_.in_shot = false;
                puck_.no_touch_idx = gidx;
                puck_.no_touch_timer = 0.35f;
                const float out_dir = gside == 0 ? 1.0f : -1.0f;
                const float side_dir = (puck_.y >= 15.0f ? 1.0f : -1.0f);
                puck_.vx = out_dir * (5.5f + rand01() * 4.5f);
                puck_.vy = side_dir * (6.0f + rand01() * 4.0f);
                puck_.z = 0.05f;

                if (was_shot) {
                    RinkEvent sv;
                    sv.kind = EventKind::Save;
                    sv.side = gside;
                    sv.actor_idx = gidx;
                    sv.target_idx = puck_.shooter_idx;
                    sv.x = puck_.x;
                    sv.y = puck_.y;
                    sv.xg = puck_.shot_xg;
                    sv.game_clock = game_clock_;
                    events_.push_back(sv);
                    if (shootout_mode_) {
                        stop_phase_ = 1;
                        stop_timer_ = 1.0f;
                        return;
                    }
                }
            }
        }

        // Goal line crossing check (Home defends x=4.0, Away defends x=56.0)
        const float left_goal = kGoalLine;
        const float right_goal = kLength - kGoalLine;

        auto check_goal_plane = [&](float plane_x, int defending_side, bool crossed) -> bool {
            if (!crossed) return false;
            const float dy_post = std::abs(puck_.y - 15.0f);
            if (dy_post <= kPostHalf && puck_.z <= kCrossbar) {
                // GOAL!
                const int scoring_side = 1 - defending_side;
                score_[scoring_side]++;
                if (puck_.in_shot) {
                    shots_[scoring_side]++;
                }
                puck_.in_shot = false;
                puck_.in_net = true;
                puck_.net_side = defending_side;
                puck_.vx *= 0.15f;
                puck_.vy *= 0.15f;
                puck_.vz = 0.0f;

                const int scorer = puck_.last_players[scoring_side][0] >= 0
                    ? puck_.last_players[scoring_side][0]
                    : (scoring_side * 6);
                agents_[scorer].action_kind = 7; // celebrate
                agents_[scorer].action_timer = 2.4f;

                RinkEvent gl;
                gl.kind = EventKind::Goal;
                gl.side = scoring_side;
                gl.actor_idx = scorer;
                gl.assist1_idx = puck_.last_players[scoring_side][1];
                gl.assist2_idx = puck_.last_players[scoring_side][2];
                gl.x = puck_.x;
                gl.y = puck_.y;
                gl.xg = puck_.shot_xg;
                gl.game_clock = game_clock_;
                events_.push_back(gl);

                stop_phase_ = 4; // goal celebration
                stop_timer_ = 2.5f;
                return true;
            }
            if (std::abs(dy_post - kPostHalf) < 0.09f && puck_.z <= kCrossbar + 0.08f) {
                // Hit goal post!
                puck_.vx = -puck_.vx * 0.68f;
                puck_.vy += (puck_.y >= 15.0f ? 4.5f : -4.5f);
                puck_.in_shot = false;
                RinkEvent pst;
                pst.kind = EventKind::Post;
                pst.side = 1 - defending_side;
                pst.actor_idx = puck_.shooter_idx;
                pst.x = plane_x;
                pst.y = puck_.y;
                pst.game_clock = game_clock_;
                events_.push_back(pst);
            } else if (puck_.in_shot && dy_post < 3.2f) {
                puck_.in_shot = false;
                RinkEvent wd;
                wd.kind = EventKind::ShotWide;
                wd.side = 1 - defending_side;
                wd.actor_idx = puck_.shooter_idx;
                wd.x = puck_.x;
                wd.y = puck_.y;
                wd.game_clock = game_clock_;
                events_.push_back(wd);
            }
            return false;
        };

        if (check_goal_plane(left_goal, 0, prev_x >= left_goal && puck_.x < left_goal)) return;
        if (check_goal_plane(right_goal, 1, prev_x <= right_goal && puck_.x > right_goal)) return;

        clamp_inside_boards(puck_.x, puck_.y, puck_.vx, puck_.vy, 0.22f, 0.62f);
    }

    // Skater pickup check for loose puck
    if (puck_.z < 0.45f) {
        int picker = -1;
        float best_d = 1.18f;
        for (int i = 0; i < 12; ++i) {
            const AgentState& a = agents_[i];
            if (!a.active || a.goalie || a.stun_timer > 0.0f) continue;
            if (puck_.no_touch_timer > 0.0f && puck_.no_touch_idx == i) continue;
            const float d = std::hypot(a.x - puck_.x, a.y - puck_.y);
            if (d < best_d) {
                best_d = d;
                picker = i;
            }
        }
        if (picker >= 0) {
            puck_.carrier = picker;
            puck_.in_shot = false;
            record_touch(picker);
            if (human_.side == agents_[picker].side) {
                human_.controlled_idx = picker;
            }
        }
    }
}

void RinkCore::step_play(float dt) {
    game_clock_ += dt;
    if (puck_.no_touch_timer > 0.0f) puck_.no_touch_timer = std::max(0.0f, puck_.no_touch_timer - dt);
    if (decision_cd_ > 0.0f) decision_cd_ = std::max(0.0f, decision_cd_ - dt);

    // Handle human actions immediately when pressed
    if (human_.side >= 0 && human_.side <= 1) {
        const int hidx = human_.controlled_idx;
        if (hidx >= 0 && hidx < 12 && agents_[hidx].active) {
            if (puck_.carrier == hidx) {
                if (human_.deke_pressed && agents_[hidx].deke_timer <= 0.0f) {
                    agents_[hidx].deke_timer = 0.48f;
                    agents_[hidx].deke_dir = -agents_[hidx].deke_dir;
                }
                if (human_.pass_pressed) {
                    const int tgt = best_pass_target(hidx);
                    if (tgt >= 0) execute_pass(hidx, tgt);
                } else if (human_.slap_pressed) {
                    execute_shot(hidx, true);
                } else if (human_.wrist_pressed) {
                    execute_shot(hidx, false);
                }
            } else {
                if (human_.pass_pressed) {
                    human_.controlled_idx = nearest_skater_to_puck(human_.side, false);
                } else if (human_.wrist_pressed) {
                    execute_poke_or_hit(hidx, false);
                } else if (human_.slap_pressed) {
                    execute_poke_or_hit(hidx, true);
                }
            }
        }
        human_.pass_pressed = false;
        human_.wrist_pressed = false;
        human_.slap_pressed = false;
        human_.deke_pressed = false;
    }

    const int owner_side = puck_.carrier >= 0 ? agents_[puck_.carrier].side : -1;

    // Update all 12 agents
    for (int i = 0; i < 12; ++i) {
        AgentState& a = agents_[i];
        if (!a.active) continue;

        if (a.stun_timer > 0.0f) a.stun_timer = std::max(0.0f, a.stun_timer - dt);
        if (a.action_timer > 0.0f) {
            a.action_timer = std::max(0.0f, a.action_timer - dt);
            if (a.action_timer == 0.0f) a.action_kind = 0;
        }
        if (a.deke_timer > 0.0f) a.deke_timer = std::max(0.0f, a.deke_timer - dt);

        if (a.goalie) {
            // Goalie crease tracking
            const float home_x = a.side == 0 ? (kGoalLine + 0.95f) : (kLength - kGoalLine - 0.95f);
            const float puck_dy = clampf((puck_.y - 15.0f) * 0.22f, -1.15f, 1.15f);
            const float challenge = (std::abs(puck_.x - home_x) < 18.0f ? (a.side == 0 ? 0.55f : -0.55f) : 0.0f);
            const float tx = home_x + challenge;
            const float ty = 15.0f + puck_dy;

            const float wx = clampf((tx - a.x) * 6.5f, -a.top_speed, a.top_speed);
            const float wy = clampf((ty - a.y) * 6.5f, -a.top_speed, a.top_speed);
            SteerOpts gopts;
            gopts.acc = a.accel;
            gopts.plain = true;
            const SteerResult sr = skate_steer(a.vx, a.vy, wx, wy, dt, gopts);
            a.vx += sr.dvx;
            a.vy += sr.dvy;
            a.x += a.vx * dt;
            a.y += a.vy * dt;
            a.heading = angle_lerp(a.heading, std::atan2(puck_.y - a.y, puck_.x - a.x), dt * 10.0f);
            continue;
        }

        // Human-controlled skater
        if (human_.side == a.side && human_.controlled_idx == i && a.stun_timer <= 0.0f) {
            const float mag = std::hypot(human_.move_x, human_.move_y);
            const float sprint_mult = (human_.sprint && a.stamina > 0.12f) ? 1.14f : 1.0f;
            if (human_.sprint && mag > 0.2f) {
                a.stamina = std::max(0.05f, a.stamina - 0.11f * dt);
            } else {
                a.stamina = std::min(1.0f, a.stamina + 0.06f * dt);
            }
            if (mag > 0.08f) {
                const float nx = human_.move_x / std::max(1.0f, mag);
                const float ny = human_.move_y / std::max(1.0f, mag);
                const float spd = a.top_speed * sprint_mult * (puck_.carrier == i ? 0.96f : 1.0f);
                SteerOpts sopts;
                sopts.acc = a.accel;
                sopts.scrub = 0.72f; // Preserves turn speed on edges (0.72 factor from gameplay-performance.md)
                const SteerResult sr = skate_steer(a.vx, a.vy, nx * spd, ny * spd, dt, sopts);
                a.vx += sr.dvx;
                a.vy += sr.dvy;
            } else {
                float dvx = 0.0f, dvy = 0.0f;
                skate_coast(a.vx, a.vy, dt, dvx, dvy);
                a.vx += dvx;
                a.vy += dvy;
            }
            a.x += a.vx * dt;
            a.y += a.vy * dt;
            clamp_inside_boards(a.x, a.y, a.vx, a.vy, 0.55f, 0.25f);
            if (std::hypot(a.vx, a.vy) > 0.35f) {
                a.heading = angle_lerp(a.heading, std::atan2(a.vy, a.vx), dt * 9.5f);
            }
            continue;
        }

        // AI skater decision & target spot
        const float dir = a.side == 0 ? 1.0f : -1.0f;
        const float opp_goal_x = a.side == 0 ? (kLength - kGoalLine) : kGoalLine;
        const float own_goal_x = a.side == 0 ? kGoalLine : (kLength - kGoalLine);
        float tx = a.x, ty = a.y;
        float urgency = 0.92f;

        if (puck_.carrier == i) {
            // AI Puck Carrier: drive toward offensive slot, pass if pressured or open teammate, shoot in zone!
            tx = opp_goal_x - dir * 6.2f;
            ty = 15.0f + std::sin(tau_ * 1.4f + i) * 4.2f;
            urgency = 0.98f;

            const float dist_goal = std::hypot(opp_goal_x - a.x, 15.0f - a.y);
            // Check nearest defender pressure
            float closest_def = 99.0f;
            const int opp_base = (1 - a.side) * 6;
            for (int r = 0; r < 5; ++r) {
                if (!agents_[opp_base + r].active) continue;
                closest_def = std::min(closest_def, std::hypot(agents_[opp_base + r].x - a.x, agents_[opp_base + r].y - a.y));
            }

            if (decision_cd_ <= 0.0f) {
                const float shoot_bias = attack_style_[a.side] == 0 ? 1.28f : (attack_style_[a.side] == 2 ? 0.78f : 1.0f);
                if (dist_goal < 13.5f && (dist_goal < 6.8f || rand01() < 0.028f * shoot_bias)) {
                    execute_shot(i, dist_goal > 10.2f);
                    decision_cd_ = 0.85f;
                } else if (!shootout_mode_ && (closest_def < 2.5f || rand01() < 0.042f)) {
                    const int mate = best_pass_target(i);
                    if (mate >= 0 && (closest_def < 2.5f || rand01() < 0.52f)) {
                        execute_pass(i, mate);
                        decision_cd_ = 0.58f;
                    } else if (closest_def < 2.2f && a.deke_timer <= 0.0f) {
                        a.deke_timer = 0.45f;
                        a.deke_dir = -a.deke_dir;
                        decision_cd_ = 0.45f;
                    }
                }
            }
        } else if (owner_side == -1) {
            // Loose puck: nearest skater chases hard, others support
            const int chaser = nearest_skater_to_puck(a.side, false);
            if (chaser == i) {
                tx = puck_.x + puck_.vx * 0.22f;
                ty = puck_.y + puck_.vy * 0.22f;
                urgency = 1.04f;
            } else {
                const float anchor_x = clampf(puck_.x - dir * (a.role >= 3 ? 9.5f : 3.5f), 6.0f, 54.0f);
                const float lane_y[5] = {15.0f, 7.0f, 23.0f, 10.5f, 19.5f};
                tx = anchor_x;
                ty = lane_y[a.role];
            }
        } else if (owner_side == a.side) {
            // Offensive support formation (1-3-1 / Umbrella on Power Play, triangle + points on 5v5)
            const bool on_pp = strength_[a.side] > strength_[1 - a.side];
            if (on_pp) {
                const float pp_spots_x[5] = {opp_goal_x - dir * 5.2f, opp_goal_x - dir * 8.5f, opp_goal_x - dir * 8.5f, opp_goal_x - dir * 15.8f, opp_goal_x - dir * 2.8f};
                const float pp_spots_y[5] = {15.0f, 7.5f, 22.5f, 15.0f, 12.5f};
                tx = pp_spots_x[a.role];
                ty = pp_spots_y[a.role];
            } else {
                const float off_depth[5] = {5.2f, 6.8f, 6.8f, 15.5f, 15.5f};
                const float off_lane[5] = {15.0f, 6.8f, 23.2f, 9.5f, 20.5f};
                const float zone_front = clampf(puck_.x + dir * 6.0f, 12.0f, 48.0f);
                tx = std::abs(opp_goal_x - puck_.x) < 22.0f ? (opp_goal_x - dir * off_depth[a.role]) : (zone_front - dir * (a.role >= 3 ? 8.0f : 0.0f));
                ty = off_lane[a.role] + std::sin(tau_ * 0.9f + i) * 1.4f;
            }
        } else {
            // Defending formation (Forecheck pressure vs PK diamond/box)
            const int presser = nearest_skater_to_puck(a.side, false);
            const bool shorthanded = strength_[a.side] < strength_[1 - a.side];
            if (presser == i && (!shorthanded || std::abs(puck_.x - own_goal_x) < 22.0f)) {
                tx = puck_.x;
                ty = puck_.y;
                urgency = 1.02f;
                const float d_carrier = std::hypot(puck_.x - a.x, puck_.y - a.y);
                if (d_carrier < 1.95f && a.action_timer <= 0.0f && rand01() < 0.09f) {
                    execute_poke_or_hit(i, d_carrier < 1.45f && rand01() < (forecheck_[a.side] == 0 ? 0.55f : 0.3f));
                }
            } else {
                const float trap_shift = forecheck_[a.side] == 0 ? 4.5f : (forecheck_[a.side] == 2 ? -3.5f : 0.0f);
                const float def_depth[5] = {8.5f, 12.5f, 12.5f, 4.2f, 4.2f};
                const float def_lane[5] = {15.0f, 9.0f, 21.0f, 12.2f, 17.8f};
                tx = clampf(own_goal_x + dir * (def_depth[a.role] + trap_shift), 5.2f, 54.8f);
                ty = clampf(def_lane[a.role] + (puck_.y - 15.0f) * 0.25f, 3.0f, 27.0f);
            }
        }

        if (a.stun_timer > 0.0f) {
            float dvx = 0.0f, dvy = 0.0f;
            skate_coast(a.vx, a.vy, dt, dvx, dvy);
            a.vx += dvx;
            a.vy += dvy;
        } else {
            const float dx = tx - a.x;
            const float dy = ty - a.y;
            const float dist = std::hypot(dx, dy);
            const float want_spd = dist < 0.4f ? 0.0f : std::min(a.top_speed * urgency, dist * 3.2f);
            const float wx = dist > 1e-4f ? (dx / dist) * want_spd : 0.0f;
            const float wy = dist > 1e-4f ? (dy / dist) * want_spd : 0.0f;
            SteerOpts sopts;
            sopts.acc = a.accel;
            sopts.scrub = 0.72f;
            const SteerResult sr = skate_steer(a.vx, a.vy, wx, wy, dt, sopts);
            a.vx += sr.dvx;
            a.vy += sr.dvy;
        }

        a.x += a.vx * dt;
        a.y += a.vy * dt;
        clamp_inside_boards(a.x, a.y, a.vx, a.vy, 0.55f, 0.25f);

        const float sp = std::hypot(a.vx, a.vy);
        if (sp > 0.35f) {
            a.heading = angle_lerp(a.heading, std::atan2(a.vy, a.vx), dt * 8.5f);
        } else {
            a.heading = angle_lerp(a.heading, std::atan2(puck_.y - a.y, puck_.x - a.x), dt * 5.0f);
        }
    }

    step_puck_substeps(dt);
}

void RinkCore::step(float dt) {
    if (!(dt > 0.0f)) return;
    const float clamped_dt = std::min(dt, 0.1f);
    tau_ += clamped_dt;

    if (stop_phase_ != 0) {
        step_stoppage(clamped_dt);
    } else {
        step_play(clamped_dt);
    }
}

void RinkCore::write_snapshot(std::vector<float>& out) const {
    out.resize(16 + 12 * 10);
    const auto mx = [&](float x) { return ends_flipped_ ? (kLength - x) : x; };
    const auto my = [&](float y) { return ends_flipped_ ? (kWidth - y) : y; };
    const auto mv = [&](float v) { return ends_flipped_ ? -v : v; };

    out[0] = tau_;
    out[1] = game_clock_;
    out[2] = static_cast<float>(stop_phase_);
    out[3] = mx(dot_x_);
    out[4] = my(dot_y_);
    out[5] = mx(puck_.x);
    out[6] = my(puck_.y);
    out[7] = puck_.z;
    out[8] = mv(puck_.vx);
    out[9] = mv(puck_.vy);
    out[10] = static_cast<float>(puck_.carrier);
    out[11] = static_cast<float>(score_[0]);
    out[12] = static_cast<float>(score_[1]);
    out[13] = static_cast<float>(shots_[0]);
    out[14] = static_cast<float>(shots_[1]);
    out[15] = static_cast<float>(human_.controlled_idx);

    for (int i = 0; i < 12; ++i) {
        const AgentState& a = agents_[i];
        const int off = 16 + i * 10;
        out[off + 0] = mx(a.x);
        out[off + 1] = my(a.y);
        out[off + 2] = mv(a.vx);
        out[off + 3] = mv(a.vy);
        out[off + 4] = ends_flipped_ ? wrap_angle(a.heading + kPi) : a.heading;
        out[off + 5] = a.active ? 1.0f : 0.0f;
        out[off + 6] = static_cast<float>(a.role);
        out[off + 7] = static_cast<float>(a.action_kind);
        out[off + 8] = a.action_timer;
        out[off + 9] = a.stamina;
    }
}

std::vector<RinkEvent> RinkCore::pop_events() {
    std::vector<RinkEvent> res;
    res.swap(events_);
    return res;
}

} // namespace khl
