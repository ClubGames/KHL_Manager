#pragma once

#include "math_ik.hpp"
#include "rink_core.hpp"

#include <godot_cpp/classes/ref_counted.hpp>
#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/variant/array.hpp>
#include <godot_cpp/variant/dictionary.hpp>
#include <godot_cpp/variant/packed_float32_array.hpp>
#include <godot_cpp/variant/string.hpp>
#include <godot_cpp/variant/vector2.hpp>
#include <godot_cpp/variant/vector3.hpp>

#include <unordered_map>

namespace godot {

class HockeyIKSolver : public RefCounted {
    GDCLASS(HockeyIKSolver, RefCounted)

protected:
    static void _bind_methods();

public:
    HockeyIKSolver() = default;
    ~HockeyIKSolver() override = default;

    double calc_segment_distance(const Vector3& a, const Vector3& b, const Vector3& c, const Vector3& d) const;
    Vector3 solve_skate_steer(const Vector2& vel, const Vector2& wish, double dt, double acc, double scrub, bool plain) const;
    PackedFloat32Array solve_skater_grip(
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
    );
    void reset_slot(int skater_slot);
    void clear_all();

private:
    std::unordered_map<int, khl::GripTemporalState> states_;
};

class HockeyRinkSim : public RefCounted {
    GDCLASS(HockeyRinkSim, RefCounted)

protected:
    static void _bind_methods();

public:
    HockeyRinkSim() = default;
    ~HockeyRinkSim() override = default;

    void setup_match(int64_t seed, bool three_on_three, bool shootout_mode);
    void set_ends_flipped(bool flipped);
    void set_agent_skills(
        int idx, const String& id, int role,
        double skating, double shooting, double passing,
        double hands, double checking, double defense, double reflex
    );
    void set_team_tactics(int side, int forecheck, int attack_style, bool pull_goalie);
    void set_strength(int home_skaters, int away_skaters);
    void set_human_control(
        int side, int controlled_idx,
        double move_x, double move_y,
        bool sprint, bool pass_pressed,
        bool wrist_pressed, bool slap_pressed, bool deke_pressed
    );
    void trigger_faceoff(double dot_x, double dot_y, int reason);
    void start_shootout_attempt(int attacking_side, int shooter_idx);
    void step(double dt);
    PackedFloat32Array get_snapshot() const;
    Array pop_events();

private:
    khl::RinkCore core_;
    mutable std::vector<float> snap_buf_;
};

} // namespace godot
