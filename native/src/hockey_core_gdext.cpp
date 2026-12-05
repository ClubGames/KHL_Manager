#include "hockey_core_gdext.hpp"

#include <cstring>

namespace godot {

namespace {
inline khl::Vec3 to_khl(const Vector3& v) {
    return {static_cast<float>(v.x), static_cast<float>(v.y), static_cast<float>(v.z)};
}
} // namespace

void HockeyIKSolver::_bind_methods() {
    ClassDB::bind_method(D_METHOD("calc_segment_distance", "a", "b", "c", "d"), &HockeyIKSolver::calc_segment_distance);
    ClassDB::bind_method(D_METHOD("solve_skate_steer", "vel", "wish", "dt", "acc", "scrub", "plain"), &HockeyIKSolver::solve_skate_steer);
    ClassDB::bind_method(
        D_METHOD(
            "solve_skater_grip", "skater_slot", "desired_top", "desired_dir",
            "desired_gap", "choke", "stick_length", "shoulder_top", "shoulder_low",
            "upper_len", "lower_len", "body_capsules", "dt"
        ),
        &HockeyIKSolver::solve_skater_grip
    );
    ClassDB::bind_method(D_METHOD("reset_slot", "skater_slot"), &HockeyIKSolver::reset_slot);
    ClassDB::bind_method(D_METHOD("clear_all"), &HockeyIKSolver::clear_all);
}

double HockeyIKSolver::calc_segment_distance(const Vector3& a, const Vector3& b, const Vector3& c, const Vector3& d) const {
    return static_cast<double>(khl::segment_distance(to_khl(a), to_khl(b), to_khl(c), to_khl(d)));
}

Vector3 HockeyIKSolver::solve_skate_steer(const Vector2& vel, const Vector2& wish, double dt, double acc, double scrub, bool plain) const {
    khl::SteerOpts opts;
    opts.acc = static_cast<float>(acc);
    opts.scrub = static_cast<float>(scrub);
    opts.plain = plain;
    const khl::SteerResult r = khl::skate_steer(vel.x, vel.y, wish.x, wish.y, static_cast<float>(dt), opts);
    return Vector3(r.dvx, r.dvy, r.stop ? 1.0f : 0.0f);
}

PackedFloat32Array HockeyIKSolver::solve_skater_grip(
    int skater_slot,
    const Vector3& desired_top,
    const Vector3& desired_dir,
    double desired_gap,
    double choke,
    double stick_length,
    const Vector3& shoulder_top,
    const Vector3& shoulder_low,
    double upper_len,
    double lower_len,
    const PackedFloat32Array& body_capsules,
    double dt
) {
    std::array<khl::Capsule, 12> caps{};
    const int n_caps = std::min<int>(12, static_cast<int>(body_capsules.size()) / 7);
    for (int i = 0; i < n_caps; ++i) {
        const int o = i * 7;
        caps[i].a = {body_capsules[o + 0], body_capsules[o + 1], body_capsules[o + 2]};
        caps[i].b = {body_capsules[o + 3], body_capsules[o + 4], body_capsules[o + 5]};
        caps[i].radius = body_capsules[o + 6];
    }

    khl::GripTemporalState& st = states_[skater_slot];
    const khl::GripSolution sol = khl::solve_grip_contact(
        to_khl(desired_top),
        to_khl(desired_dir),
        static_cast<float>(desired_gap),
        static_cast<float>(choke),
        static_cast<float>(stick_length),
        to_khl(shoulder_top),
        to_khl(shoulder_low),
        static_cast<float>(upper_len),
        static_cast<float>(lower_len),
        caps.data(),
        n_caps,
        static_cast<float>(dt),
        &st
    );

    PackedFloat32Array out;
    out.resize(20);
    out[0] = sol.top_hand.x;   out[1] = sol.top_hand.y;   out[2] = sol.top_hand.z;
    out[3] = sol.low_hand.x;   out[4] = sol.low_hand.y;   out[5] = sol.low_hand.z;
    out[6] = sol.stick_base.x; out[7] = sol.stick_base.y; out[8] = sol.stick_base.z;
    out[9] = sol.stick_dir.x;  out[10] = sol.stick_dir.y; out[11] = sol.stick_dir.z;
    out[12] = sol.elbow_top.x; out[13] = sol.elbow_top.y; out[14] = sol.elbow_top.z;
    out[15] = sol.elbow_low.x; out[16] = sol.elbow_low.y; out[17] = sol.elbow_low.z;
    out[18] = sol.gap;
    out[19] = sol.error;
    return out;
}

void HockeyIKSolver::reset_slot(int skater_slot) {
    states_.erase(skater_slot);
}

void HockeyIKSolver::clear_all() {
    states_.clear();
}

void HockeyRinkSim::_bind_methods() {
    ClassDB::bind_method(D_METHOD("setup_match", "seed", "three_on_three", "shootout_mode"), &HockeyRinkSim::setup_match);
    ClassDB::bind_method(D_METHOD("set_ends_flipped", "flipped"), &HockeyRinkSim::set_ends_flipped);
    ClassDB::bind_method(
        D_METHOD("set_agent_skills", "idx", "id", "role", "skating", "shooting", "passing", "hands", "checking", "defense", "reflex"),
        &HockeyRinkSim::set_agent_skills
    );
    ClassDB::bind_method(D_METHOD("set_team_tactics", "side", "forecheck", "attack_style", "pull_goalie"), &HockeyRinkSim::set_team_tactics);
    ClassDB::bind_method(D_METHOD("set_strength", "home_skaters", "away_skaters"), &HockeyRinkSim::set_strength);
    ClassDB::bind_method(
        D_METHOD(
            "set_human_control", "side", "controlled_idx", "move_x", "move_y",
            "sprint", "pass_pressed", "wrist_pressed", "slap_pressed", "deke_pressed"
        ),
        &HockeyRinkSim::set_human_control
    );
    ClassDB::bind_method(D_METHOD("trigger_faceoff", "dot_x", "dot_y", "reason"), &HockeyRinkSim::trigger_faceoff);
    ClassDB::bind_method(D_METHOD("start_shootout_attempt", "attacking_side", "shooter_idx"), &HockeyRinkSim::start_shootout_attempt);
    ClassDB::bind_method(D_METHOD("step", "dt"), &HockeyRinkSim::step);
    ClassDB::bind_method(D_METHOD("get_snapshot"), &HockeyRinkSim::get_snapshot);
    ClassDB::bind_method(D_METHOD("pop_events"), &HockeyRinkSim::pop_events);
}

void HockeyRinkSim::setup_match(int64_t seed, bool three_on_three, bool shootout_mode) {
    core_.setup_match(static_cast<uint32_t>(seed), three_on_three, shootout_mode);
}

void HockeyRinkSim::set_ends_flipped(bool flipped) {
    core_.set_ends_flipped(flipped);
}

void HockeyRinkSim::set_agent_skills(
    int idx, const String& id, int role,
    double skating, double shooting, double passing,
    double hands, double checking, double defense, double reflex
) {
    core_.set_agent_skills(
        idx, id.utf8().get_data(), role,
        static_cast<float>(skating), static_cast<float>(shooting), static_cast<float>(passing),
        static_cast<float>(hands), static_cast<float>(checking), static_cast<float>(defense), static_cast<float>(reflex)
    );
}

void HockeyRinkSim::set_team_tactics(int side, int forecheck, int attack_style, bool pull_goalie) {
    core_.set_team_tactics(side, forecheck, attack_style, pull_goalie);
}

void HockeyRinkSim::set_strength(int home_skaters, int away_skaters) {
    core_.set_strength(home_skaters, away_skaters);
}

void HockeyRinkSim::set_human_control(
    int side, int controlled_idx,
    double move_x, double move_y,
    bool sprint, bool pass_pressed,
    bool wrist_pressed, bool slap_pressed, bool deke_pressed
) {
    khl::HumanInput hi;
    hi.side = side;
    hi.controlled_idx = controlled_idx;
    hi.move_x = static_cast<float>(move_x);
    hi.move_y = static_cast<float>(move_y);
    hi.sprint = sprint;
    hi.pass_pressed = pass_pressed;
    hi.wrist_pressed = wrist_pressed;
    hi.slap_pressed = slap_pressed;
    hi.deke_pressed = deke_pressed;
    core_.set_human_control(hi);
}

void HockeyRinkSim::trigger_faceoff(double dot_x, double dot_y, int reason) {
    core_.trigger_faceoff(static_cast<float>(dot_x), static_cast<float>(dot_y), reason);
}

void HockeyRinkSim::start_shootout_attempt(int attacking_side, int shooter_idx) {
    core_.start_shootout_attempt(attacking_side, shooter_idx);
}

void HockeyRinkSim::step(double dt) {
    core_.step(static_cast<float>(dt));
}

PackedFloat32Array HockeyRinkSim::get_snapshot() const {
    core_.write_snapshot(snap_buf_);
    PackedFloat32Array arr;
    arr.resize(static_cast<int>(snap_buf_.size()));
    if (!snap_buf_.empty()) {
        std::memcpy(arr.ptrw(), snap_buf_.data(), snap_buf_.size() * sizeof(float));
    }
    return arr;
}

Array HockeyRinkSim::pop_events() {
    Array out;
    const std::vector<khl::RinkEvent> evs = core_.pop_events();
    for (const khl::RinkEvent& ev : evs) {
        Dictionary d;
        d["kind"] = static_cast<int>(ev.kind);
        d["side"] = ev.side;
        d["actor_idx"] = ev.actor_idx;
        d["target_idx"] = ev.target_idx;
        d["assist1_idx"] = ev.assist1_idx;
        d["assist2_idx"] = ev.assist2_idx;
        d["x"] = ev.x;
        d["y"] = ev.y;
        d["xg"] = ev.xg;
        d["game_clock"] = ev.game_clock;
        d["detail"] = String::utf8(ev.detail.c_str());
        out.append(d);
    }
    return out;
}

} // namespace godot
