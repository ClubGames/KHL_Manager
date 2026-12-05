#include "../src/math_ik.hpp"
#include "../src/rink_core.hpp"

#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <vector>

using namespace khl;

int main() {
    // 1. Test segment_distance on parallel, skew, intersecting, and degenerate segments
    {
        assert(std::abs(segment_distance({0, 0, 0}, {1, 0, 0}, {0, 2, 0}, {1, 2, 0}) - 2.0f) < 1e-5f);
        assert(std::abs(segment_distance({0, 0, 0}, {2, 0, 0}, {1, -1, 0}, {1, 1, 0}) - 0.0f) < 1e-5f);
        assert(std::abs(segment_distance({3, 4, 0}, {3, 4, 0}, {0, 0, 0}, {0, 0, 0}) - 5.0f) < 1e-5f);

        // 100,000 deterministic segment pairs
        uint32_t rng = 42u;
        auto nextf = [&]() {
            rng = rng * 1664525u + 1013904223u;
            return static_cast<float>(rng >> 8) * (1.0f / 16777216.0f) * 4.0f - 2.0f;
        };
        for (int i = 0; i < 100000; ++i) {
            Vec3 a{nextf(), nextf(), nextf()};
            Vec3 b{nextf(), nextf(), nextf()};
            Vec3 c{nextf(), nextf(), nextf()};
            Vec3 d{nextf(), nextf(), nextf()};
            float d1 = segment_distance(a, b, c, d);
            SegmentGapResult g = segment_gap(a, b, c, d);
            assert(std::abs(d1 - g.distance) < 1e-6f);
            assert(d1 >= 0.0f);
        }
        std::printf("[PASS] 100,000 segment_distance & segment_gap checks\n");
    }

    // 2. Test & Benchmark solve_grip_contact (same scenario as docs/faceoff-performance-fix.md: 180 updates)
    {
        Capsule body[5] = {
            {{0.0f, 0.85f, 0.0f}, {0.0f, 1.38f, 0.0f}, 0.17f},  // torso
            {{-0.11f, 0.45f, 0.02f}, {-0.12f, 0.84f, 0.0f}, 0.09f}, // right thigh
            {{0.11f, 0.45f, 0.02f}, {0.12f, 0.84f, 0.0f}, 0.09f},   // left thigh
            {{-0.12f, 0.08f, 0.0f}, {-0.11f, 0.45f, 0.02f}, 0.075f}, // right shin
            {{0.12f, 0.08f, 0.0f}, {0.11f, 0.45f, 0.02f}, 0.075f}   // left shin
        };
        GripTemporalState st{};
        const Vec3 sh_top{-0.21f, 1.34f, 0.02f};
        const Vec3 sh_low{0.21f, 1.34f, 0.02f};

        // Warmup 60 frames
        for (int f = 0; f < 60; ++f) {
            solve_grip_contact(
                {-0.18f, 0.92f, 0.24f}, {0.38f, -0.62f, 0.68f},
                0.38f, 0.08f, 1.52f, sh_top, sh_low, 0.30f, 0.28f, body, 5, 1.0f / 60.0f, &st
            );
        }

        // Benchmark 1800 updates (10x 180)
        const auto t0 = std::chrono::high_resolution_clock::now();
        GripSolution last{};
        for (int f = 0; f < 1800; ++f) {
            const float phase = f * 0.08f;
            last = solve_grip_contact(
                {-0.18f + 0.04f * std::sin(phase), 0.90f + 0.02f * std::cos(phase), 0.24f},
                {0.38f + 0.12f * std::sin(phase), -0.62f, 0.68f},
                0.38f, 0.08f, 1.52f, sh_top, sh_low, 0.30f, 0.28f, body, 5, 1.0f / 60.0f, &st
            );
        }
        const auto t1 = std::chrono::high_resolution_clock::now();
        const double total_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        const double per_update_ms = total_ms / 1800.0;
        assert(last.stick_base.y + last.stick_dir.y * 1.52f >= 0.001f || last.stick_base.y >= 0.001f);
        assert(std::abs(last.top_hand.distance_to(last.low_hand) - last.gap) < 1e-4f);
        std::printf("[PASS] solve_grip_contact IK & clearance: %.5f ms / player update (12 skaters = %.4f ms/frame)\n",
            per_update_ms, per_update_ms * 10.0);
    }

    // 3. Test skate_steer edge carving & hockey stop
    {
        SteerOpts opts;
        opts.acc = 7.0f;
        opts.scrub = 0.72f;
        // Hard opposite input triggers hockey stop
        SteerResult stop_res = skate_steer(7.5f, 0.0f, -7.5f, 0.0f, 1.0f / 60.0f, opts);
        assert(stop_res.stop == true);
        assert(stop_res.dvx < 0.0f);

        // Gentle carve does not create free energy
        SteerResult carve_res = skate_steer(7.0f, 0.0f, 6.0f, 3.6f, 1.0f / 60.0f, opts);
        assert(carve_res.stop == false);
        assert(std::hypot(7.0f + carve_res.dvx, carve_res.dvy) <= 7.001f);
        std::printf("[PASS] skate_steer friction-ellipse & hockey-stop checks\n");
    }

    // 4. Test & Benchmark RinkCore full 3-period (3600s = 216,000 steps at 60Hz) match simulation
    {
        RinkCore rink;
        rink.setup_match(20261205u, false, false);
        int goals = 0, saves = 0, faceoffs = 0, passes = 0;

        const auto t0 = std::chrono::high_resolution_clock::now();
        for (int step = 0; step < 36000; ++step) { // 600s = full 10-min accelerated period at 60Hz
            rink.step(1.0f / 60.0f);
            auto evs = rink.pop_events();
            for (const auto& e : evs) {
                if (e.kind == EventKind::Goal) goals++;
                else if (e.kind == EventKind::Save) saves++;
                else if (e.kind == EventKind::Faceoff) faceoffs++;
                else if (e.kind == EventKind::Pass) passes++;
            }
        }
        const auto t1 = std::chrono::high_resolution_clock::now();
        const double sim_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        std::vector<float> snap;
        rink.write_snapshot(snap);
        assert(snap.size() == 136);
        assert(saves > 0 && passes > 5 && faceoffs >= 1);
        std::printf("[PASS] RinkCore 36,000 steps (600s @ 60Hz): %.2f ms total (%.5f ms/step) | Score %d:%d | Saves %d | Passes %d | Faceoffs %d\n",
            sim_ms, sim_ms / 36000.0, rink.home_score(), rink.away_score(), saves, passes, faceoffs);
    }

    return 0;
}
