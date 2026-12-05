#pragma once

#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

namespace khl {

struct Vec3 {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;

    constexpr Vec3() = default;
    constexpr Vec3(float px, float py, float pz) : x(px), y(py), z(pz) {}

    inline Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
    inline Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
    inline Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
    inline Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
    inline Vec3& operator-=(const Vec3& o) { x -= o.x; y -= o.y; z -= o.z; return *this; }

    inline float dot(const Vec3& o) const { return x * o.x + y * o.y + z * o.z; }
    inline Vec3 cross(const Vec3& o) const {
        return {y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x};
    }
    inline float length_sq() const { return x * x + y * y + z * z; }
    inline float length() const { return std::sqrt(length_sq()); }
    inline float distance_to(const Vec3& o) const { return (*this - o).length(); }
    inline float distance_sq_to(const Vec3& o) const { return (*this - o).length_sq(); }

    inline Vec3 normalized() const {
        float l = length();
        return l > 1e-8f ? Vec3{x / l, y / l, z / l} : Vec3{0.0f, 0.0f, 1.0f};
    }

    inline Vec3 lerp(const Vec3& to, float t) const {
        return {x + (to.x - x) * t, y + (to.y - y) * t, z + (to.z - z) * t};
    }

    inline Vec3 rotated_axis(const Vec3& axis_unit, float angle_rad) const {
        float c = std::cos(angle_rad);
        float s = std::sin(angle_rad);
        return (*this) * c + axis_unit.cross(*this) * s + axis_unit * (axis_unit.dot(*this) * (1.0f - c));
    }

    inline float angle_to(const Vec3& o) const {
        float denom = std::sqrt(length_sq() * o.length_sq());
        if (denom < 1e-10f) return 0.0f;
        float d = dot(o) / denom;
        if (d < -1.0f) d = -1.0f;
        if (d > 1.0f) d = 1.0f;
        return std::acos(d);
    }
};

struct Capsule {
    Vec3 a;
    Vec3 b;
    float radius = 0.05f;
};

struct SegmentGapResult {
    float s = 0.0f;
    float t = 0.0f;
    float distance = 0.0f;
    Vec3 push;
};

struct SteerOpts {
    float acc = 6.5f;
    float brake = 1.7f;
    float grip = 1.6f;
    float scrub = 0.72f;
    float burst = 0.3f;
    bool plain = false;
};

struct SteerResult {
    float dvx = 0.0f;
    float dvy = 0.0f;
    bool stop = false;
};

struct ArmBendResult {
    Vec3 pole;
    Vec3 elbow;
    float depth = 0.0f;
};

struct GripTemporalState {
    bool valid = false;
    Vec3 top;
    Vec3 dir{0.0f, -0.5f, 0.86f};
    float gap = 0.36f;
    Vec3 poles[2] = {{0.2f, -0.3f, -0.6f}, {-0.2f, -0.3f, -0.6f}};
};

struct GripSolution {
    Vec3 top_hand;
    Vec3 low_hand;
    Vec3 stick_base;
    Vec3 stick_dir;
    Vec3 elbow_top;
    Vec3 elbow_low;
    float gap = 0.36f;
    float error = 0.0f;
};

float segment_distance(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d);
SegmentGapResult segment_gap(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d);

ArmBendResult arm_bend(
    const Vec3& shoulder,
    const Vec3& hand,
    float upper_len,
    float lower_len,
    const Vec3& pole_hint,
    const Capsule* caps,
    int cap_count,
    const Vec3* previous_pole = nullptr,
    int steps = 28,
    float max_pole_turn = 3.14159265f
);

GripSolution solve_grip_contact(
    const Vec3& desired_top,
    const Vec3& desired_dir,
    float desired_gap,
    float choke,
    float stick_length,
    const Vec3& shoulder_top,
    const Vec3& shoulder_low,
    float upper_len,
    float lower_len,
    const Capsule* body_caps,
    int body_cap_count,
    float dt,
    GripTemporalState* state
);

SteerResult skate_steer(float vx, float vy, float wx, float wy, float dt, const SteerOpts& opts);
void skate_coast(float vx, float vy, float dt, float& out_dvx, float& out_dvy);

} // namespace khl
