#include "math_ik.hpp"

#include <algorithm>
#include <cmath>

namespace khl {

namespace {
constexpr float kPi = 3.14159265358979323846f;
constexpr float kGripNear = 0.24f;
constexpr float kGripFar = 0.56f;
constexpr float kGripSteer = 0.08f;

inline float clampf(float v, float lo, float hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

inline float clamp01(float x) {
    return clampf(x, 0.0f, 1.0f);
}

float closest_segments(
    const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d,
    SegmentGapResult* out
) {
    const float ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const float vx = d.x - c.x, vy = d.y - c.y, vz = d.z - c.z;
    const float wx = a.x - c.x, wy = a.y - c.y, wz = a.z - c.z;

    const float uu = ux * ux + uy * uy + uz * uz;
    const float vv = vx * vx + vy * vy + vz * vz;
    const float uv = ux * vx + uy * vy + uz * vz;
    const float uw = ux * wx + uy * wy + uz * wz;
    const float vw = vx * wx + vy * wy + vz * wz;

    float s = 0.0f, t = 0.0f;
    if (uu < 1e-12f) {
        t = vv < 1e-12f ? 0.0f : clamp01(vw / vv);
    } else if (vv < 1e-12f) {
        s = clamp01(-uw / uu);
    } else {
        const float den = uu * vv - uv * uv;
        s = den > 1e-12f ? clamp01((uv * vw - uw * vv) / den) : 0.0f;
        t = (uv * s + vw) / vv;
        if (t < 0.0f) {
            t = 0.0f;
            s = clamp01(-uw / uu);
        } else if (t > 1.0f) {
            t = 1.0f;
            s = clamp01((uv - uw) / uu);
        }
    }

    const float dx = (a.x + ux * s) - (c.x + vx * t);
    const float dy = (a.y + uy * s) - (c.y + vy * t);
    const float dz = (a.z + uz * s) - (c.z + vz * t);
    const float dist = std::sqrt(dx * dx + dy * dy + dz * dz);
    if (out) {
        out->s = s;
        out->t = t;
        out->distance = dist;
        out->push = {dx, dy, dz};
    }
    return dist;
}

struct FitCandidate {
    Vec3 top;
    Vec3 low;
    Vec3 base;
    Vec3 dir;
    float gap = 0.36f;
    float choke = 0.08f;
    float error = 0.0f;
};

FitCandidate fit_grip_contact(
    const Vec3& top_in,
    const Vec3& direction,
    float gap_in,
    float choke_in,
    float length,
    const Vec3 shoulders[2],
    float min_reach,
    float max_reach,
    const Capsule* body,
    int body_count,
    float gap_lo,
    float gap_hi
) {
    Vec3 top = top_in;
    const Vec3 dir = direction.normalized();
    float gap = clampf(gap_in, gap_lo, gap_hi);
    float choke = std::min(choke_in, length - 0.11f);

    for (int iter = 0; iter < 24; ++iter) {
        const Vec3 before = top;
        const float gap_before = gap;

        const Vec3 c = top - shoulders[1];
        const float axial = c.dot(dir);
        const float rad_sq = std::max(0.0f, max_reach * max_reach - (c.length_sq() - axial * axial));
        const float radial = std::sqrt(rad_sq);
        const float lo = std::max(gap_lo, axial - radial);
        const float hi = std::min(gap_hi, axial + radial);
        if (lo <= hi) {
            gap = clampf(gap, lo, hi);
        }

        for (int side = 0; side < 2; ++side) {
            const Vec3 w = side == 0 ? top : (top - dir * gap);
            const Vec3 delta = w - shoulders[side];
            const float dist = delta.length();
            if (dist > max_reach && dist > 1e-8f) {
                top += delta * ((max_reach - dist) / dist);
            } else if (dist < min_reach && dist > 1e-8f) {
                top += delta * ((min_reach - dist) / dist);
            }
            for (int ci = 0; ci < body_count; ++ci) {
                const Capsule& cap = body[ci];
                const Vec3 p = side == 0 ? top : (top - dir * gap);
                const SegmentGapResult hit = segment_gap(p, p, cap.a, cap.b);
                const float need = cap.radius + 0.055f - hit.distance;
                if (need > 0.0f) {
                    const Vec3 centre = p - hit.push;
                    const float r_need = cap.radius + 0.056f;
                    const float rem = r_need * r_need - (p.x - centre.x) * (p.x - centre.x) - (p.y - centre.y) * (p.y - centre.y);
                    const float front = centre.z + std::sqrt(std::max(0.0f, rem));
                    top.z += std::max(0.0f, front - p.z);
                }
            }
        }

        if (dir.y > 0.01f) {
            choke = std::min(choke, std::max(0.06f, (top.y - 0.002f) / dir.y));
        }
        const Vec3 base = top - dir * choke;
        const Vec3 end = base + dir * length;
        for (int ci = 0; ci < body_count; ++ci) {
            const Capsule& cap = body[ci];
            const SegmentGapResult hit = segment_gap(base, end, cap.a, cap.b);
            const float need = cap.radius + 0.027f - hit.distance;
            if (need > 0.0f) {
                Vec3 push = hit.push.normalized();
                if (push.length_sq() < 0.1f) push = {0.0f, 0.0f, 1.0f};
                top += push * (need + 0.001f);
            }
        }
        const float floor_y = std::min(top.y - choke * dir.y, top.y + (length - choke) * dir.y);
        if (floor_y < 0.002f) {
            top.y += 0.002f - floor_y;
        }
        if (top.distance_sq_to(before) < 1e-11f && std::abs(gap - gap_before) < 1e-5f) {
            break;
        }
    }

    const Vec3 low = top - dir * gap;
    const Vec3 base = top - dir * choke;
    const Vec3 end = base + dir * length;
    float error = 0.0f;
    for (int side = 0; side < 2; ++side) {
        const Vec3 w = side == 0 ? top : low;
        const float d = w.distance_to(shoulders[side]);
        error = std::max(error, std::max(d - max_reach, min_reach - d));
    }
    for (int ci = 0; ci < body_count; ++ci) {
        error = std::max(error, body[ci].radius + 0.025f - segment_distance(base, end, body[ci].a, body[ci].b));
    }
    return {top, low, base, dir, gap, choke, error};
}

} // namespace

float segment_distance(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d) {
    return closest_segments(a, b, c, d, nullptr);
}

SegmentGapResult segment_gap(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d) {
    SegmentGapResult res;
    closest_segments(a, b, c, d, &res);
    return res;
}

ArmBendResult arm_bend(
    const Vec3& s,
    const Vec3& hand,
    float a,
    float b,
    const Vec3& pole,
    const Capsule* caps,
    int cap_count,
    const Vec3* previous,
    int steps,
    float max_pole_turn
) {
    Vec3 axis = hand - s;
    const float raw_len = axis.length();
    const float min_dist = std::max(std::abs(a - b) + 0.52f * std::min(a, b), 0.01f);
    const float dist = clampf(raw_len, min_dist, (a + b) * 0.999f);
    if (axis.length_sq() < 1e-10f) {
        axis = {0.0f, -1.0f, 0.0f};
    } else {
        axis = axis * (1.0f / raw_len);
    }

    const float cos_a = clampf((a * a + dist * dist - b * b) / (2.0f * a * dist), -1.0f, 1.0f);
    const Vec3 centre = s + axis * (a * cos_a);
    const float radius = a * std::sqrt(std::max(0.0f, 1.0f - cos_a * cos_a));

    Vec3 n = pole - axis * pole.dot(axis);
    Vec3 transported{0.0f, 0.0f, 0.0f};
    bool has_transported = false;
    if (previous) {
        transported = (*previous) - axis * previous->dot(axis);
        if (transported.length_sq() > 1e-8f) {
            has_transported = true;
            const float firm = clamp01((n.length() - 0.005f) / 0.04f);
            if (n.length_sq() > 1e-8f) n = n.normalized();
            transported = transported.normalized();
            n = n * firm + transported * (1.0f - firm);
        }
    }
    if (n.length_sq() < 1e-8f) {
        n = Vec3{0.0f, 0.0f, 1.0f} - axis * axis.z;
        if (n.length_sq() < 1e-8f) {
            n = Vec3{1.0f, 0.0f, 0.0f} - axis * axis.x;
        }
    }
    n = n.normalized();

    if (has_transported) {
        const float angle = std::atan2(axis.dot(transported.cross(n)), transported.dot(n));
        const float turn = clampf(angle, -max_pole_turn, max_pole_turn);
        n = (transported * std::cos(turn) + axis.cross(transported) * std::sin(turn)).normalized();
    }

    const Vec3 tangent = axis.cross(n).normalized();
    const Vec3 end = s + axis * dist;

    auto eval_penetration = [&](const Vec3& v, Vec3& out_elbow) -> float {
        out_elbow = centre + v * radius;
        const Vec3 sleeve = s.lerp(out_elbow, 0.55f);
        float depth = 0.0f;
        for (int ci = 0; ci < cap_count; ++ci) {
            const Capsule& c = caps[ci];
            depth = std::max(depth, c.radius + 0.045f - segment_distance(sleeve, out_elbow, c.a, c.b));
            depth = std::max(depth, c.radius + 0.045f - segment_distance(out_elbow, end, c.a, c.b));
        }
        return depth;
    };

    Vec3 best_pole = n;
    Vec3 best_elbow;
    float best_depth = eval_penetration(n, best_elbow);
    float best_score = best_depth * 1000.0f;
    if (best_depth < 0.001f) {
        return {best_pole, best_elbow, best_depth};
    }

    for (int i = 1; i <= steps; ++i) {
        const float sign = (i % 2) ? 1.0f : -1.0f;
        const float angle = std::ceil(i * 0.5f) * (2.0f * kPi / static_cast<float>(steps)) * sign;
        const Vec3 v = n * std::cos(angle) + tangent * std::sin(angle);
        if (has_transported && v.angle_to(transported) > max_pole_turn + 1e-6f) continue;
        Vec3 cand_elbow;
        const float dep = eval_penetration(v, cand_elbow);
        const float cost = dep * 1000.0f + (1.0f - v.dot(n)) + (previous ? 0.15f * (1.0f - v.dot(*previous)) : 0.0f);
        if (cost < best_score) {
            best_score = cost;
            best_pole = v;
            best_elbow = cand_elbow;
            best_depth = dep;
        }
    }
    return {best_pole, best_elbow, best_depth};
}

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
) {
    const float clamped_gap = clampf(desired_gap, kGripNear, kGripFar);
    const Vec3 shoulders[2] = {shoulder_top, shoulder_low};
    const float min_reach = std::max(0.08f, std::abs(upper_len - lower_len) + 0.08f);
    const float max_reach = (upper_len + lower_len) * 0.985f;

    const bool has_prev = state && state->valid && dt > 0.0f;
    const float gap_lo = has_prev ? std::max(kGripNear, state->gap - 1.6f * dt) : kGripNear;
    const float gap_hi = has_prev ? std::min(kGripFar, state->gap + 1.6f * dt) : kGripFar;

    const Vec3 base_dir = desired_dir.normalized();
    std::array<Vec3, 7> alternatives;
    alternatives[0] = base_dir;
    const Vec3 axes[3] = {{1.0f, 0.0f, 0.0f}, {0.0f, 1.0f, 0.0f}, {0.0f, 0.0f, 1.0f}};
    int alt_count = 1;
    for (int ai = 0; ai < 3; ++ai) {
        alternatives[alt_count++] = base_dir.rotated_axis(axes[ai], -kGripSteer);
        alternatives[alt_count++] = base_dir.rotated_axis(axes[ai], kGripSteer);
    }

    const float alphas_temporal[5] = {1.0f, 0.75f, 0.5f, 0.25f, 0.0f};
    const float alphas_instant[1] = {1.0f};
    const float* alphas = has_prev ? alphas_temporal : alphas_instant;
    const int alpha_count = has_prev ? 5 : 1;

    GripSolution best{};
    Vec3 best_poles[2] = {{0.2f, -0.3f, -0.6f}, {-0.2f, -0.3f, -0.6f}};
    float best_cost = 1e9f;
    bool found = false;

    for (int di = 0; di < alt_count; ++di) {
        const Vec3& alt = alternatives[di];
        for (int ai = 0; ai < alpha_count; ++ai) {
            const float alpha = alphas[ai];
            const Vec3 at = has_prev ? state->top.lerp(desired_top, alpha) : desired_top;
            const Vec3 aim = has_prev ? state->dir.lerp(alt, alpha).normalized() : alt;
            if (has_prev && state->dir.angle_to(aim) > 10.0f * dt + 1e-4f && alpha > 0.0f) continue;

            for (int ahead = 0; ahead < 4; ++ahead) {
                const Vec3 origin = at + Vec3{0.0f, 0.0f, ahead * 0.02f};
                const FitCandidate fit = fit_grip_contact(
                    origin, aim, clamped_gap, choke, stick_length,
                    shoulders, min_reach, max_reach, body_caps, body_cap_count, gap_lo, gap_hi
                );

                const Vec3 pole_hints[2] = {
                    {shoulder_top.x >= 0.0f ? 0.35f : -0.35f, -0.35f, -0.55f},
                    {shoulder_low.x >= 0.0f ? 0.35f : -0.35f, -0.35f, -0.55f}
                };
                const ArmBendResult ik0 = arm_bend(
                    shoulder_top, fit.top, upper_len, lower_len, pole_hints[0],
                    body_caps, body_cap_count, has_prev ? &state->poles[0] : nullptr, 20, has_prev ? 8.0f * dt + 0.15f : kPi
                );
                const ArmBendResult ik1 = arm_bend(
                    shoulder_low, fit.low, upper_len, lower_len, pole_hints[1],
                    body_caps, body_cap_count, has_prev ? &state->poles[1] : nullptr, 20, has_prev ? 8.0f * dt + 0.15f : kPi
                );

                const float pen = std::max(ik0.depth, ik1.depth);
                const float err = std::max(fit.error, pen);
                const float cost = err * 500.0f
                    + fit.top.distance_to(desired_top) * 2.5f
                    + fit.dir.angle_to(base_dir) * 0.8f
                    + ahead * 0.05f
                    + (1.0f - alpha) * 0.35f;

                if (!found || cost < best_cost) {
                    found = true;
                    best_cost = cost;
                    best.top_hand = fit.top;
                    best.low_hand = fit.low;
                    best.stick_base = fit.base;
                    best.stick_dir = fit.dir;
                    best.elbow_top = ik0.elbow;
                    best.elbow_low = ik1.elbow;
                    best.gap = fit.gap;
                    best.error = err;
                    best_poles[0] = ik0.pole;
                    best_poles[1] = ik1.pole;
                    if (err < 0.0005f && di == 0 && ai == 0 && ahead == 0) {
                        goto done;
                    }
                }
            }
        }
    }

done:
    if (state && found) {
        state->valid = true;
        state->top = best.top_hand;
        state->dir = best.stick_dir;
        state->gap = best.gap;
        state->poles[0] = best_poles[0];
        state->poles[1] = best_poles[1];
    }
    return best;
}

SteerResult skate_steer(float vx, float vy, float wx, float wy, float dt, const SteerOpts& o) {
    if (!(dt > 0.0f) || !(o.acc > 0.0f)) return {0.0f, 0.0f, false};
    float dvx = wx - vx, dvy = wy - vy;
    const float sp = std::hypot(vx, vy);
    const float dl = std::hypot(dvx, dvy);
    if (dl < 1e-9f) return {0.0f, 0.0f, false};

    if (o.plain || sp < 1.2f) {
        const float mult = o.plain
            ? ((sp > 0.5f && dvx * vx + dvy * vy < 0.0f) ? o.brake : 1.0f)
            : (1.0f + o.burst * (1.0f - sp / 4.0f));
        const float lim = o.acc * dt * mult;
        if (dl > lim) {
            dvx *= lim / dl;
            dvy *= lim / dl;
        }
        return {dvx, dvy, false};
    }

    const float tx = vx / sp, ty = vy / sp;
    float along = dvx * tx + dvy * ty;
    float across = -dvx * ty + dvy * tx;
    const float wsp = std::hypot(wx, wy);
    const float dot = wx * tx + wy * ty;
    const bool stop = (sp > 3.0f && wsp < 0.8f) || (dot < -0.26f * wsp);

    if (!stop) {
        along = (1.0f - o.scrub) * (wsp - sp) + o.scrub * along;
    }

    const float lim_a = o.acc * dt * (along >= 0.0f
        ? (1.0f + o.burst * std::max(0.0f, 1.0f - sp / 4.0f))
        : (stop ? o.brake * 1.25f : o.brake));
    const float lim_n = o.acc * dt * (stop ? 0.35f : o.grip);

    if (stop) along = std::min(along, 0.0f);

    const float e = std::hypot(along / lim_a, across / lim_n);
    if (e > 1.0f) {
        along /= e;
        across /= e;
    }

    dvx = along * tx - across * ty;
    dvy = along * ty + across * tx;

    const float nx = vx + dvx, ny = vy + dvy;
    const float next = std::hypot(nx, ny);
    const float max_speed = sp + std::max(0.0f, std::min(wsp - sp, lim_a));
    if (next > max_speed && next > 0.0f) {
        dvx = nx * max_speed / next - vx;
        dvy = ny * max_speed / next - vy;
    }
    return {dvx, dvy, stop};
}

void skate_coast(float vx, float vy, float dt, float& out_dvx, float& out_dvy) {
    const float speed = std::hypot(vx, vy);
    if (!(dt > 0.0f) || speed < 1e-9f) {
        out_dvx = 0.0f;
        out_dvy = 0.0f;
        return;
    }
    constexpr float blade_drag = 0.35f;
    constexpr float air_drag = 0.06f;
    const float next = std::max(0.0f, (speed + blade_drag / air_drag) * std::exp(-air_drag * dt) - blade_drag / air_drag);
    const float factor = next / speed - 1.0f;
    out_dvx = vx * factor;
    out_dvy = vy * factor;
}

} // namespace khl
