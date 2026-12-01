//! 惑星の地形を作る（WebAssembly 版）。
//!
//! 1. ノイズで大陸の形を作る（座標を二重にゆがめ、山脈の帯・台地・峡谷・砂丘を重ね、端は海に沈める）
//! 2. 火山を置き、雨粒を大量に落として斜面を削る（水による浸食）。崩れやすい斜面は崩す（熱による風化）
//! 3. クレーターと奇岩の柱を置く（浸食のあとに置くので、くっきり残る）
//! 4. 海の高さを決め、水がどこへ流れるかを求めて、湖と川を作る（川は谷を少し掘り下げる）
//! 5. 高さ・水面の高さ・法線・水の流れ・溶岩をまとめ、名所（山頂・火山・湖・滝など）の位置を返す
//!
//! シードと設定が同じなら、いつも同じ地形になる。

use std::cmp::Reverse;
use std::collections::BinaryHeap;

// --- ノイズ ---

struct Perlin {
    p: [u8; 512],
    off: f32,
}

impl Perlin {
    fn new(seed: u32) -> Self {
        let mut perm: [u8; 256] = core::array::from_fn(|i| i as u8);
        let mut s = (seed ^ 0x9e37_79b9) | 1;
        for i in (1..256).rev() {
            s = xorshift(s);
            perm.swap(i, (s % (i as u32 + 1)) as usize);
        }
        Perlin { p: core::array::from_fn(|i| perm[i & 255]), off: (s & 0xffff) as f32 / 97.0 + 0.37 }
    }

    fn noise(&self, x: f32, y: f32) -> f32 {
        let (x, y) = (x + self.off, y + self.off * 0.7);
        let (xi, yi) = (x.floor() as i32 & 255, y.floor() as i32 & 255);
        let (xf, yf) = (x - x.floor(), y - y.floor());
        let (u, v) = (fade(xf), fade(yf));
        let p = &self.p;
        let a = p[xi as usize] as usize + yi as usize;
        let b = p[xi as usize + 1] as usize + yi as usize;
        let lerp = |t: f32, a: f32, b: f32| a + t * (b - a);
        lerp(
            v,
            lerp(u, grad(p[a], xf, yf), grad(p[b], xf - 1.0, yf)),
            lerp(u, grad(p[a + 1], xf, yf - 1.0), grad(p[b + 1], xf - 1.0, yf - 1.0)),
        )
    }

    // 細かさの違うノイズを重ねる。gain が大きいほどゴツゴツする
    fn fbm(&self, x: f32, y: f32, octaves: u32, gain: f32) -> f32 {
        let (mut sum, mut amp, mut freq, mut norm) = (0.0, 1.0, 1.0, 0.0);
        for _ in 0..octaves {
            sum += self.noise(x * freq, y * freq) * amp;
            norm += amp;
            amp *= gain;
            freq *= 2.03;
        }
        sum / norm
    }

    // 尾根: ノイズの絶対値を反転させると、細く切り立った稜線になる（0〜1）
    fn ridged(&self, x: f32, y: f32, octaves: u32) -> f32 {
        let (mut sum, mut amp, mut freq, mut norm, mut prev) = (0.0, 1.0, 1.0, 0.0, 1.0);
        for _ in 0..octaves {
            let r = 1.0 - (self.noise(x * freq, y * freq) * 1.6).abs().min(1.0);
            let r = r * r;
            sum += r * amp * prev;
            norm += amp;
            prev = r;
            amp *= 0.5;
            freq *= 2.1;
        }
        sum / norm
    }
}

fn fade(t: f32) -> f32 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

fn grad(h: u8, x: f32, y: f32) -> f32 {
    match h & 7 {
        0 => x + y,
        1 => -x + y,
        2 => x - y,
        3 => -x - y,
        4 => x,
        5 => -x,
        6 => y,
        _ => -y,
    }
}

fn smoothstep(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn xorshift(mut s: u32) -> u32 {
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    s
}

struct Rng(u32);
impl Rng {
    fn next(&mut self) -> f32 {
        self.0 = xorshift(self.0);
        self.0 as f32 / 4_294_967_296.0
    }
    fn range(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.next()
    }
}

// --- 設定 ---

/// JS から書き込む設定（terrain_params が返す場所に、この順で f32 を並べる）
pub struct Params {
    pub amp: f32,         // 高さの大きさ (m)
    pub rough: f32,       // ゴツゴツ具合（0.4〜0.6）
    pub ridge: f32,       // 山脈の強さ（0〜1）
    pub warp: f32,        // 地形のゆがみ（0〜1）
    pub terrace: f32,     // 段丘の強さ（0〜1）
    pub erosion: f32,     // 1マスあたりの雨粒の数（0 で浸食なし）
    pub islands: f32,     // 0 でひとつの大陸、1 で島々
    pub volcanoes: f32,   // 火山の数
    pub craters: f32,     // クレーターの数
    pub canyons: f32,     // 峡谷の深さ（0〜1）
    pub dunes: f32,       // 砂丘の強さ（0〜1）
    pub pillars: f32,     // 奇岩の柱の多さ（0〜1）
    pub alpine: f32,      // 峰の鋭さ（0〜1）
    pub rivers: f32,      // 川の多さ（0 で川なし）
    pub water_frac: f32,  // 海に沈む割合（0〜1）
    pub lava: f32,        // 火口に溶岩を溜める（0 か 1）
    pub plateau: f32,     // 高い台地（メサ）の強さ（0〜1）
    pub thermal: f32,     // 崩れやすさ（0〜1）
}

impl Params {
    fn from(p: &[f32; 32]) -> Self {
        Params {
            amp: p[0],
            rough: p[1],
            ridge: p[2],
            warp: p[3],
            terrace: p[4],
            erosion: p[5],
            islands: p[6],
            volcanoes: p[7],
            craters: p[8],
            canyons: p[9],
            dunes: p[10],
            pillars: p[11],
            alpine: p[12],
            rivers: p[13],
            water_frac: p[14],
            lava: p[15],
            plateau: p[16],
            thermal: p[17],
        }
    }
}

// 名所の種類（JS 側と合わせる）
pub const F_PEAK: f32 = 1.0;
pub const F_VOLCANO: f32 = 2.0;
pub const F_CRATER: f32 = 3.0;
pub const F_LAKE: f32 = 4.0;
pub const F_FALL: f32 = 5.0;
pub const F_CANYON: f32 = 6.0;
pub const F_PILLAR: f32 = 7.0;
pub const F_MESA: f32 = 8.0;
pub const FEATURE_LEN: usize = 8; // [種類, x, z, 半径, 高さ, 向きx, 向きz, 予備]

pub struct Terrain {
    pub heights: Vec<f32>,  // n×n、メートル
    pub map: Vec<u8>,       // n×n×4: 法線の x と z、水の流れた量、溶岩
    pub water: Vec<f32>,    // n×n、水面の高さ（水のない所は地面より下）
    pub features: Vec<f32>, // 名所 FEATURE_LEN 個ずつ
    pub sea: f32,
}

// --- 地形づくり ---

pub fn generate(seed: u32, n: usize, world: f32, p: &Params) -> Terrain {
    let noise = |k: u32| Perlin::new(seed.wrapping_mul(0x9e37_79b1).wrapping_add(k));
    let (base, mount, wx, wz) = (noise(1), noise(2), noise(3), noise(4));
    let (belt, canyon, plat, detail, dune) = (noise(5), noise(6), noise(7), noise(8), noise(9));
    let mut rng = Rng(seed ^ 0x5bd1_e995 | 1);
    let mut h = vec![0f32; n * n];
    let mut features: Vec<f32> = Vec::new();
    let feature = world / 3.5; // 大きな起伏の幅 (m)
    let cell = world / (n - 1) as f32;
    let coord = |i: usize| i as f32 / (n - 1) as f32 - 0.5;
    let to_world = |i: usize| coord(i) * world;

    // 1. ノイズで地形の骨組み
    let wind = rng.range(0.0, std::f32::consts::TAU);
    let (wdx, wdz) = (wind.cos(), wind.sin());
    let mut best_canyon = (0f32, 0usize);
    let mut best_mesa = (0f32, 0usize);
    for j in 0..n {
        for i in 0..n {
            let (u, v) = (coord(i), coord(j));
            let (x, z) = (u * world / feature, v * world / feature);
            // 座標を二重にずらすと、流れるような、入り組んだ形になる
            let (qx, qz) = (wx.fbm(x * 0.8, z * 0.8, 4, 0.5), wz.fbm(x * 0.8 + 5.2, z * 0.8 + 1.3, 4, 0.5));
            let (px, pz) = (x + p.warp * 0.9 * qx, z + p.warp * 0.9 * qz);
            let (rx, rz) = (wx.fbm(px * 1.7 + 1.7, pz * 1.7 + 9.2, 3, 0.5), wz.fbm(px * 1.7 + 8.3, pz * 1.7 + 2.8, 3, 0.5));
            let (px2, pz2) = (px + p.warp * 0.35 * rx, pz + p.warp * 0.35 * rz);

            // 大陸（低い周波数）と島々（高い周波数）を混ぜる
            let b = base.fbm(px2, pz2, 8, p.rough) * (1.0 - p.islands * 0.5)
                + base.fbm(px2 * 2.6 + 11.0, pz2 * 2.6, 6, p.rough) * p.islands * 0.75;
            // 山脈は帯のように並ぶ（どこにでもあるのではなく、平野と山地ができる）
            let beltv = smoothstep(-0.12, 0.3, belt.fbm(px * 0.55 + 3.0, pz * 0.55, 3, 0.5));
            let r = mount.ridged(px2 * 1.4, pz2 * 1.4, 6).powf(1.0 + p.alpine * 1.2);
            let mut hv = b * 0.85 + r * p.ridge * beltv * smoothstep(-0.2, 0.25, b) * 1.25;
            // 丘: 平野にも小さな起伏
            hv += detail.fbm(px2 * 4.0, pz2 * 4.0, 4, 0.5) * 0.05;

            // 台地（メサ）: まわりより一段高い平らな面と、切り立った崖
            if p.plateau > 0.0 {
                let m = smoothstep(0.02, 0.07, plat.fbm(px * 1.1, pz * 1.1, 5, 0.55) + 0.06);
                let top = 0.42 + b * 0.18;
                let mv = hv.max(top) * m + hv * (1.0 - m);
                hv += (mv - hv) * p.plateau;
                if m * p.plateau > best_mesa.0 && u * u + v * v < 0.09 {
                    best_mesa = (m * p.plateau + top * 0.01, j * n + i);
                }
            }
            if p.terrace > 0.0 {
                let steps = 8.0;
                let t = hv * steps;
                let stepped = (t.floor() + smoothstep(0.38, 0.58, t - t.floor())) / steps;
                hv += (stepped - hv) * p.terrace;
            }
            // 峡谷: ノイズがちょうど 0 になる線に沿って、底の平らな深い溝を刻む
            if p.canyons > 0.0 {
                let c = canyon.fbm(px * 0.9, pz * 0.9, 5, 0.5).abs();
                let width = 0.035 + 0.02 * detail.noise(px * 2.0, pz * 2.0);
                let cut = 1.0 - smoothstep(width * 0.35, width, c);
                let depth = p.canyons * 0.55 * cut * smoothstep(-0.05, 0.25, hv);
                hv -= depth;
                if depth > best_canyon.0 && u * u + v * v < 0.1 {
                    best_canyon = (depth, j * n + i);
                }
            }
            // 砂丘: 風の向きにそろった波を、ノイズでうねらせる
            if p.dunes > 0.0 {
                let along = (x * wdx + z * wdz) * 9.0 + detail.fbm(x * 1.5, z * 1.5, 3, 0.5) * 6.0;
                let wave = 1.0 - (along.sin() * 0.5 + 0.5).powf(0.6);
                let lowland = 1.0 - smoothstep(0.1, 0.45, hv);
                hv += wave * p.dunes * 0.06 * lowland * (0.6 + 0.4 * dune.noise(x * 2.0, z * 2.0));
            }

            // 中心から離れるほど海の底に沈めて、陸の外側を自然に終わらせる（海岸線はノイズで崩す）
            let coast = (u * u + v * v).sqrt() + wx.fbm(x * 0.5 + 9.0, z * 0.5, 3, 0.5) * 0.12;
            let edge = smoothstep(0.3 + p.islands * 0.05, 0.48, coast);
            h[j * n + i] = hv + (-0.55 - hv) * edge;
        }
    }
    if best_canyon.0 > 0.05 {
        let (i, j) = (best_canyon.1 % n, best_canyon.1 / n);
        features.extend_from_slice(&[F_CANYON, to_world(i), to_world(j), 400.0, 0.0, 0.0, 0.0, 0.0]);
    }
    if best_mesa.0 > 0.5 {
        let (i, j) = (best_mesa.1 % n, best_mesa.1 / n);
        features.extend_from_slice(&[F_MESA, to_world(i), to_world(j), 500.0, 0.0, 0.0, 0.0, 0.0]);
    }

    // 2. 火山: 陸地の高めの所に、くぼんだ火口をもつ円すいの山を置く
    let mut calderas: Vec<(f32, f32, f32)> = Vec::new(); // (u, v, 火口の半径)
    let mut volcano_list: Vec<(f32, f32, f32)> = Vec::new();
    for _ in 0..(p.volcanoes as usize) {
        let mut best = (f32::MIN, 0.0, 0.0);
        for _ in 0..14 {
            let (u, v) = (rng.range(-0.3, 0.3), rng.range(-0.3, 0.3));
            if volcano_list.iter().any(|&(a, b, r)| ((a - u).powi(2) + (b - v).powi(2)).sqrt() < r * 2.5) {
                continue;
            }
            let i = ((u + 0.5) * (n - 1) as f32) as usize;
            let j = ((v + 0.5) * (n - 1) as f32) as usize;
            let score = h[j * n + i] + rng.range(0.0, 0.2);
            if score > best.0 {
                best = (score, u, v);
            }
        }
        if best.0 == f32::MIN {
            continue;
        }
        let (cu, cv) = (best.1, best.2);
        let radius = rng.range(0.045, 0.085);
        let height = rng.range(0.7, 1.15);
        let dc = 0.13; // 火口の半径（radius に対する割合）
        let cd = height * rng.range(0.18, 0.3);
        let span = (radius * 2.8 * (n - 1) as f32) as i32;
        let (ci, cj) = (((cu + 0.5) * (n - 1) as f32) as i32, ((cv + 0.5) * (n - 1) as f32) as i32);
        let profile = |d: f32| height * (-2.4 * d).exp() * (1.0 - smoothstep(1.6, 2.6, d));
        for j in (cj - span).max(0)..(cj + span).min(n as i32) {
            for i in (ci - span).max(0)..(ci + span).min(n as i32) {
                let (u, v) = (coord(i as usize), coord(j as usize));
                let d = ((u - cu).powi(2) + (v - cv).powi(2)).sqrt() / radius;
                let (x, z) = (u * 40.0, v * 40.0);
                let gully = 1.0 + 0.12 * detail.fbm(x * 1.3, z * 1.3, 3, 0.5) + 0.08 * (1.0 - (detail.noise(x * 3.0, z * 3.0) * 2.0).abs());
                let cone = if d < dc { profile(dc) - cd * (1.0 - (d / dc).powi(2)) } else { profile(d) * gully };
                let k = j as usize * n + i as usize;
                // 火口のまわりでは元の起伏を薄めて、きれいな円すいにする
                let keep = smoothstep(0.3, 1.4, d);
                h[k] = h[k] * keep + h[k].max(0.05) * (1.0 - keep) + cone;
            }
        }
        calderas.push((cu, cv, radius * dc));
        volcano_list.push((cu, cv, radius));
    }

    // 3. 浸食
    let mut flow = vec![0f32; n * n];
    if p.erosion > 0.0 {
        // 浸食の強さが解像度に左右されないよう、1マスあたりの傾きをそろえてから削る
        let k = n as f32 / 256.0;
        for v in h.iter_mut() {
            *v *= k;
        }
        erode(&mut h, n, (p.erosion * (n * n) as f32) as u32, seed, &mut flow);
        for v in h.iter_mut() {
            *v /= k;
        }
    }

    // ここからはメートルで扱う
    for v in h.iter_mut() {
        *v *= p.amp;
    }
    if p.thermal > 0.0 {
        thermal(&mut h, n, cell * (1.3 - p.thermal * 0.6), 6);
    }

    // 4. クレーター: 大きさはべき分布（小さいものほど多い）。縁が盛り上がり、大きなものには中央丘
    let mut crater_list: Vec<(f32, f32, f32)> = Vec::new();
    for _ in 0..(p.craters as usize) {
        let radius = 60.0 * (12.0f32).powf(rng.next().powi(3)); // 60〜720 m
        let (cx, cz) = (rng.range(-0.38, 0.38) * world, rng.range(-0.38, 0.38) * world);
        let depth = radius * rng.range(0.16, 0.24);
        let rim = depth * 0.3;
        let span = (radius * 2.4 / cell) as i32 + 1;
        let (ci, cj) = (((cx / world + 0.5) * (n - 1) as f32) as i32, ((cz / world + 0.5) * (n - 1) as f32) as i32);
        // 縁の高さを基準に、中を平らな皿にする
        let floor = h[(cj.clamp(0, n as i32 - 1) as usize) * n + ci.clamp(0, n as i32 - 1) as usize];
        for j in (cj - span).max(0)..(cj + span).min(n as i32) {
            for i in (ci - span).max(0)..(ci + span).min(n as i32) {
                let (x, z) = (to_world(i as usize), to_world(j as usize));
                let wob = 1.0 + 0.08 * detail.noise(x * 0.01, z * 0.01);
                let d = ((x - cx).powi(2) + (z - cz).powi(2)).sqrt() / (radius * wob);
                let k = j as usize * n + i as usize;
                if d < 1.0 {
                    let bowl = -depth * (1.0 - d * d) + rim * d.powi(6);
                    let peak = if radius > 300.0 { depth * 0.35 * (-(d / 0.16).powi(2)).exp() } else { 0.0 };
                    let flat = 1.0 - smoothstep(0.6, 1.0, d);
                    h[k] = (h[k] + bowl) * (1.0 - flat * 0.6) + (floor + bowl) * flat * 0.6 + peak;
                } else {
                    // 外側には飛び散った土（エジェクタ）
                    let ej = rim * (-(d - 1.0) * 3.5).exp() * (0.8 + 0.4 * detail.noise(x * 0.03, z * 0.03));
                    h[k] += ej;
                }
            }
        }
        crater_list.push((cx, cz, radius));
    }
    crater_list.sort_by(|a, b| b.2.total_cmp(&a.2));
    for &(x, z, r) in crater_list.iter().take(2) {
        features.extend_from_slice(&[F_CRATER, x, z, r, 0.0, 0.0, 0.0, 0.0]);
    }

    // 5. 奇岩の柱: 平らな頂きと切り立った側面をもつ、塔のような岩
    let mut tallest = (0f32, 0f32, 0f32, 0f32);
    if p.pillars > 0.0 {
        let cs = 300.0;
        let g = (world / cs) as i32;
        for gz in -g / 2..g / 2 {
            for gx in -g / 2..g / 2 {
                let mut r = Rng((seed ^ (gx as u32).wrapping_mul(73_856_093) ^ (gz as u32).wrapping_mul(19_349_663)) | 1);
                r.next();
                if r.next() > p.pillars * 0.55 {
                    continue;
                }
                let (cx, cz) = ((gx as f32 + r.range(0.2, 0.8)) * cs, (gz as f32 + r.range(0.2, 0.8)) * cs);
                if cx.abs() > world * 0.36 || cz.abs() > world * 0.36 {
                    continue;
                }
                let radius = r.range(28.0, 75.0);
                let tall = r.range(60.0, 240.0) * (0.6 + p.pillars * 0.6);
                let span = (radius * 1.6 / cell) as i32 + 1;
                let (ci, cj) = (((cx / world + 0.5) * (n - 1) as f32) as i32, ((cz / world + 0.5) * (n - 1) as f32) as i32);
                let base_h = h[(cj.clamp(0, n as i32 - 1) as usize) * n + ci.clamp(0, n as i32 - 1) as usize];
                let top = base_h + tall;
                for j in (cj - span).max(0)..(cj + span).min(n as i32) {
                    for i in (ci - span).max(0)..(ci + span).min(n as i32) {
                        let (x, z) = (to_world(i as usize), to_world(j as usize));
                        let wob = 1.0 + 0.15 * detail.noise(x * 0.02 + gx as f32, z * 0.02);
                        let d = ((x - cx).powi(2) + (z - cz).powi(2)).sqrt() / (radius * wob);
                        let k = j as usize * n + i as usize;
                        // 根もとは少し広がる（崩れた岩のすそ）
                        let body = 1.0 - smoothstep(0.82, 1.0, d);
                        let skirt = (1.0 - smoothstep(0.9, 1.6, d)) * 0.18;
                        let target = top - (d * d) * 6.0;
                        h[k] = h[k].max(h[k] + (target - h[k]) * body).max(h[k] + tall * skirt * (1.0 - d.min(1.6) / 1.6));
                    }
                }
                if tall > tallest.0 {
                    tallest = (tall, cx, cz, radius);
                }
            }
        }
        if tallest.0 > 0.0 {
            features.extend_from_slice(&[F_PILLAR, tallest.1, tallest.2, tallest.3, tallest.0, 0.0, 0.0, 0.0]);
        }
    }

    // 6. 海の高さ（地形の何割が沈むか）
    let mut sorted: Vec<f32> = h.iter().step_by(7).copied().collect();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let sea = if p.water_frac > 0.0 {
        sorted[((sorted.len() as f32 * p.water_frac) as usize).min(sorted.len() - 1)]
    } else {
        sorted[0] - 50.0
    };

    // 7. 水: 湖と川
    let water = hydrology(&mut h, n, cell, sea, p, &mut features, &to_world, &mut flow);

    // 火山の名所（高さは浸食のあとで測る）
    for &(cu, cv, radius) in &volcano_list {
        let (x, z) = (cu * world, cv * world);
        let i = ((cu + 0.5) * (n - 1) as f32) as usize;
        let j = ((cv + 0.5) * (n - 1) as f32) as usize;
        let mut top = f32::MIN;
        let span = (radius * 0.25 * (n - 1) as f32) as usize + 1;
        for jj in j.saturating_sub(span)..(j + span).min(n) {
            for ii in i.saturating_sub(span)..(i + span).min(n) {
                top = top.max(h[jj * n + ii]);
            }
        }
        features.extend_from_slice(&[F_VOLCANO, x, z, radius * world, top, 0.0, 0.0, p.lava]);
    }

    // 山頂: 高い順に、互いに離れたものを3つまで
    let mut idx: Vec<usize> = (0..n * n).step_by(3).collect();
    idx.sort_by(|&a, &b| h[b].total_cmp(&h[a]));
    let mut peaks: Vec<(f32, f32)> = Vec::new();
    for &k in idx.iter().take(n * n / 30) {
        if peaks.len() >= 3 || h[k] < sea + p.amp * 0.25 {
            break;
        }
        let (x, z) = (to_world(k % n), to_world(k / n));
        if x.abs() > world * 0.4 || z.abs() > world * 0.4 {
            continue;
        }
        if peaks.iter().all(|&(a, b)| ((a - x).powi(2) + (b - z).powi(2)).sqrt() > 2200.0) {
            peaks.push((x, z));
            features.extend_from_slice(&[F_PEAK, x, z, 300.0, h[k], 0.0, 0.0, 0.0]);
        }
    }

    // 法線・流れ・溶岩をまとめる
    let mut map = vec![0u8; n * n * 4];
    for j in 0..n {
        for i in 0..n {
            let at = |a: usize, b: usize| h[b.min(n - 1) * n + a.min(n - 1)];
            let (l, r) = (at(i.saturating_sub(1), j), at(i + 1, j));
            let (d, u) = (at(i, j.saturating_sub(1)), at(i, j + 1));
            let (nx, nz) = ((l - r) / (2.0 * cell), (d - u) / (2.0 * cell));
            let len = (nx * nx + 1.0 + nz * nz).sqrt();
            let o = (j * n + i) * 4;
            map[o] = ((nx / len * 0.5 + 0.5) * 255.0) as u8;
            map[o + 1] = ((nz / len * 0.5 + 0.5) * 255.0) as u8;
            map[o + 2] = ((flow[j * n + i] + 1.0).ln() * 45.0).min(255.0) as u8;
            let mut lava = 0.0f32;
            if p.lava > 0.0 {
                let (u, v) = (coord(i), coord(j));
                for &(cu, cv, rc) in &calderas {
                    let d = ((u - cu).powi(2) + (v - cv).powi(2)).sqrt() / rc;
                    lava = lava.max(1.0 - smoothstep(0.45, 0.85, d));
                }
            }
            map[o + 3] = (lava * 255.0) as u8;
        }
    }
    Terrain { heights: h, map, water, features, sea }
}

// 水の流れ: 海（と地形の端）から順に陸地を「水で満たしながら」たどる（priority flood）。
// たどった順の逆に雨水を集めれば、各マスに流れ込む水の量がわかる。
// 満たした高さが地面より十分高い所は湖、たくさん水が集まる所は川。
#[allow(clippy::too_many_arguments)]
fn hydrology(
    h: &mut [f32], n: usize, cell: f32, sea: f32, p: &Params, features: &mut Vec<f32>,
    to_world: &dyn Fn(usize) -> f32, flow: &mut [f32],
) -> Vec<f32> {
    let key = |v: f32| {
        let b = v.to_bits();
        (if b >> 31 == 1 { !b } else { b | 0x8000_0000 }) as u64
    };
    let mut fill = h.to_vec();
    let mut parent = vec![u32::MAX; n * n];
    let mut done = vec![false; n * n];
    let mut order: Vec<u32> = Vec::with_capacity(n * n);
    let mut heap = BinaryHeap::new();
    for k in 0..n * n {
        let (i, j) = (k % n, k / n);
        if i == 0 || j == 0 || i == n - 1 || j == n - 1 || h[k] <= sea {
            done[k] = true;
            heap.push(Reverse((key(fill[k]) << 32) | k as u64));
        }
    }
    const NB: [(i32, i32); 8] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1), (1, -1), (-1, -1)];
    while let Some(Reverse(e)) = heap.pop() {
        let c = (e & 0xffff_ffff) as usize;
        order.push(c as u32);
        let (ci, cj) = ((c % n) as i32, (c / n) as i32);
        for (dx, dy) in NB {
            let (ni, nj) = (ci + dx, cj + dy);
            if ni < 0 || nj < 0 || ni >= n as i32 || nj >= n as i32 {
                continue;
            }
            let k = nj as usize * n + ni as usize;
            if done[k] {
                continue;
            }
            done[k] = true;
            fill[k] = fill[k].max(fill[c] + 0.001);
            parent[k] = c as u32;
            heap.push(Reverse((key(fill[k]) << 32) | k as u64));
        }
    }
    let mut acc = vec![1f32; n * n];
    for &c in order.iter().rev() {
        let pk = parent[c as usize];
        if pk != u32::MAX {
            acc[pk as usize] += acc[c as usize];
        }
    }

    let mut water: Vec<f32> = h.iter().map(|&v| v - 6.0).collect();
    // 湖は雨の降る星だけ（川のない星のくぼみは乾いたまま）
    let lake_min = if p.rivers > 0.0 { 2.0 } else { f32::MAX };
    let is_lake = |k: usize, h: &[f32]| fill[k] - h[k] > lake_min && h[k] > sea;
    let lake_mask: Vec<bool> = (0..n * n).map(|k| is_lake(k, h)).collect();

    // 川: 流れ込む面積がしきい値を超えた所。水面は満たした高さに合わせる（下流ほど低い）
    if p.rivers > 0.0 {
        let area = 3.0e6 / p.rivers; // m²
        let t = area / (cell * cell);
        let orig = h.to_vec();
        for k in 0..n * n {
            if acc[k] < t || lake_mask[k] || orig[k] <= sea {
                continue;
            }
            let strength = (acc[k] / t).ln();
            let depth = (1.5 + strength * 1.6).min(9.0);
            let level = fill[k] - 0.4;
            h[k] = h[k].min(level - depth);
            water[k] = water[k].max(level);
            // 大きな川は両岸にも広げる
            if acc[k] > t * 1.5 {
                let (i, j) = ((k % n) as i32, (k / n) as i32);
                let rad = if acc[k] > t * 25.0 { 2 } else { 1 };
                for dy in -rad..=rad {
                    for dx in -rad..=rad {
                        let (ni, nj) = (i + dx, j + dy);
                        if ni < 0 || nj < 0 || ni >= n as i32 || nj >= n as i32 || (dx == 0 && dy == 0) {
                            continue;
                        }
                        let q = nj as usize * n + ni as usize;
                        let fall = ((dx * dx + dy * dy) as f32).sqrt() / (rad as f32 + 0.8);
                        h[q] = h[q].min(level - depth * (1.0 - fall) * 0.8);
                        water[q] = water[q].max(level.min(orig[q] + 0.3));
                    }
                }
            }
            flow[k] = flow[k].max(acc[k].sqrt());
        }

        // 滝: 川の水面が短い距離で大きく落ちる所
        let mut falls: Vec<(f32, usize, usize)> = Vec::new();
        for k in 0..n * n {
            if acc[k] < t * 2.0 || lake_mask[k] {
                continue;
            }
            let mut q = k;
            for _ in 0..4 {
                let pk = parent[q];
                if pk == u32::MAX {
                    break;
                }
                q = pk as usize;
            }
            let drop = fill[k] - fill[q];
            if drop > 18.0 && orig[q] > sea - 1.0 {
                falls.push((drop * (acc[k] / t).ln().max(0.5), k, q));
            }
        }
        falls.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut picked: Vec<(f32, f32)> = Vec::new();
        for &(_, k, q) in &falls {
            if picked.len() >= 2 {
                break;
            }
            let (x, z) = (to_world(k % n), to_world(k / n));
            if picked.iter().any(|&(a, b)| ((a - x).powi(2) + (b - z).powi(2)).sqrt() < 1500.0) {
                continue;
            }
            picked.push((x, z));
            let (x2, z2) = (to_world(q % n), to_world(q / n));
            let len = ((x2 - x).powi(2) + (z2 - z).powi(2)).sqrt().max(1.0);
            features.extend_from_slice(&[F_FALL, x, z, 60.0, fill[k], (x2 - x) / len, (z2 - z) / len, fill[k] - fill[q]]);
        }
    }

    // 湖
    for k in 0..n * n {
        if lake_mask[k] {
            water[k] = water[k].max(fill[k]);
        }
    }
    // 大きな湖を名所にする（つながった湖のマスを数える）
    let mut seen = vec![false; n * n];
    let mut lakes: Vec<(usize, f32, f32, f32)> = Vec::new();
    let mut stack = Vec::new();
    for s in 0..n * n {
        if !lake_mask[s] || seen[s] {
            continue;
        }
        let (mut count, mut sx, mut sz) = (0usize, 0f32, 0f32);
        seen[s] = true;
        stack.push(s);
        while let Some(c) = stack.pop() {
            count += 1;
            sx += to_world(c % n);
            sz += to_world(c / n);
            let (ci, cj) = ((c % n) as i32, (c / n) as i32);
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let (ni, nj) = (ci + dx, cj + dy);
                if ni < 0 || nj < 0 || ni >= n as i32 || nj >= n as i32 {
                    continue;
                }
                let k = nj as usize * n + ni as usize;
                if lake_mask[k] && !seen[k] {
                    seen[k] = true;
                    stack.push(k);
                }
            }
        }
        lakes.push((count, sx / count as f32, sz / count as f32, fill[s]));
    }
    lakes.sort_by(|a, b| b.0.cmp(&a.0));
    for &(count, x, z, level) in lakes.iter().take(2) {
        let area = count as f32 * cell * cell;
        if area < 120_000.0 {
            break;
        }
        features.extend_from_slice(&[F_LAKE, x, z, (area / std::f32::consts::PI).sqrt(), level, 0.0, 0.0, area]);
    }

    for w in water.iter_mut() {
        *w = w.max(sea);
    }
    water
}

// 熱による風化: 決まった角度より急な斜面は、上から下へ崩れる
fn thermal(h: &mut [f32], n: usize, talus: f32, iterations: usize) {
    for _ in 0..iterations {
        for j in 1..n - 1 {
            for i in 1..n - 1 {
                let k = j * n + i;
                for q in [k + 1, k + n] {
                    let d = h[k] - h[q];
                    if d.abs() > talus {
                        let m = (d.abs() - talus) * 0.25 * d.signum();
                        h[k] -= m;
                        h[q] += m;
                    }
                }
            }
        }
    }
}

// 雨粒による浸食。粒は坂を転がり、速いほど多くの土を運べる。
// 運べる量より多く持っているか、上り坂になったら土を置いていく
fn erode(h: &mut [f32], n: usize, droplets: u32, seed: u32, flow: &mut [f32]) {
    const INERTIA: f32 = 0.05;
    const CAPACITY: f32 = 4.0;
    const MIN_CAPACITY: f32 = 0.01;
    const DEPOSIT: f32 = 0.3;
    const ERODE: f32 = 0.3;
    const EVAPORATE: f32 = 0.015;
    const GRAVITY: f32 = 4.0;
    const LIFETIME: usize = 48;
    const RADIUS: i32 = 2;

    // 削るときは周りのマスから少しずつ取る
    let mut brush = Vec::new();
    let mut total = 0.0;
    for dy in -RADIUS..=RADIUS {
        for dx in -RADIUS..=RADIUS {
            let d = ((dx * dx + dy * dy) as f32).sqrt();
            if d <= RADIUS as f32 {
                let w = 1.0 - d / (RADIUS as f32 + 0.5);
                brush.push((dx, dy, w));
                total += w;
            }
        }
    }
    for b in brush.iter_mut() {
        b.2 /= total;
    }

    // 位置 (x, y) の高さと傾き（周りの4マスから）
    let sample = |h: &[f32], x: f32, y: f32| {
        let (ix, iy) = (x as usize, y as usize);
        let (fx, fy) = (x - ix as f32, y - iy as f32);
        let i = iy * n + ix;
        let (a, b, c, d) = (h[i], h[i + 1], h[i + n], h[i + n + 1]);
        let gx = (b - a) * (1.0 - fy) + (d - c) * fy;
        let gy = (c - a) * (1.0 - fx) + (d - b) * fx;
        let height = a * (1.0 - fx) * (1.0 - fy) + b * fx * (1.0 - fy) + c * (1.0 - fx) * fy + d * fx * fy;
        (height, gx, gy)
    };

    let mut s = seed | 1;
    let mut rand = || {
        s = xorshift(s);
        s as f32 / 4_294_967_296.0
    };
    let limit = (n - 3) as f32;
    for _ in 0..droplets {
        let (mut x, mut y) = (1.0 + rand() * limit, 1.0 + rand() * limit);
        let (mut dx, mut dy) = (0.0f32, 0.0f32);
        let (mut speed, mut water, mut sediment) = (1.0f32, 1.0f32, 0.0f32);
        for _ in 0..LIFETIME {
            let (ix, iy) = (x as usize, y as usize);
            let (fx, fy) = (x - ix as f32, y - iy as f32);
            let (height, gx, gy) = sample(h, x, y);
            dx = dx * INERTIA - gx * (1.0 - INERTIA);
            dy = dy * INERTIA - gy * (1.0 - INERTIA);
            let len = (dx * dx + dy * dy).sqrt();
            if len < 1e-6 {
                break;
            }
            dx /= len;
            dy /= len;
            x += dx;
            y += dy;
            if x < 1.0 || y < 1.0 || x >= limit || y >= limit {
                break;
            }
            let dh = sample(h, x, y).0 - height;
            let capacity = (-dh * speed * water * CAPACITY).max(MIN_CAPACITY);
            let i = iy * n + ix;
            if sediment > capacity || dh > 0.0 {
                let amount = if dh > 0.0 { dh.min(sediment) } else { (sediment - capacity) * DEPOSIT };
                sediment -= amount;
                h[i] += amount * (1.0 - fx) * (1.0 - fy);
                h[i + 1] += amount * fx * (1.0 - fy);
                h[i + n] += amount * (1.0 - fx) * fy;
                h[i + n + 1] += amount * fx * fy;
            } else {
                let amount = ((capacity - sediment) * ERODE).min(-dh);
                for &(ox, oy, w) in &brush {
                    let (cx, cy) = (ix as i32 + ox, iy as i32 + oy);
                    if cx >= 0 && cy >= 0 && (cx as usize) < n && (cy as usize) < n {
                        h[cy as usize * n + cx as usize] -= amount * w;
                    }
                }
                sediment += amount;
            }
            speed = (speed * speed - dh * GRAVITY).max(0.0).sqrt();
            water *= 1.0 - EVAPORATE;
            flow[i] += water;
        }
    }
}

// --- JS とのやりとり ---

static mut PARAMS: [f32; 32] = [0.0; 32];

/// 設定を書き込む場所（f32 が 32 個）。Params の順に並べる
#[no_mangle]
pub extern "C" fn terrain_params() -> *mut f32 {
    core::ptr::addr_of_mut!(PARAMS).cast()
}

/// world: 一辺の長さ (m)。設定は先に terrain_params の場所へ書いておく
#[no_mangle]
pub extern "C" fn terrain_generate(seed: u32, n: u32, world: f32) -> *mut Terrain {
    let p = Params::from(unsafe { &*core::ptr::addr_of!(PARAMS) });
    Box::into_raw(Box::new(generate(seed, n as usize, world, &p)))
}

/// kind: 0 = 高さ (f32)、1 = 法線と流れと溶岩 (u8×4)、2 = 水面の高さ (f32)、3 = 名所 (f32)
///
/// # Safety
/// terrain_generate で作った有効なポインタを渡すこと。
#[no_mangle]
pub unsafe extern "C" fn terrain_ptr(t: *const Terrain, kind: u32) -> *const u8 {
    let t = &*t;
    match kind {
        0 => t.heights.as_ptr() as *const u8,
        1 => t.map.as_ptr(),
        2 => t.water.as_ptr() as *const u8,
        _ => t.features.as_ptr() as *const u8,
    }
}

/// 要素の数（バイト数ではない）
///
/// # Safety
/// terrain_generate で作った有効なポインタを渡すこと。
#[no_mangle]
pub unsafe extern "C" fn terrain_len(t: *const Terrain, kind: u32) -> u32 {
    let t = &*t;
    (match kind {
        0 => t.heights.len(),
        1 => t.map.len(),
        2 => t.water.len(),
        _ => t.features.len(),
    }) as u32
}

/// 海面の高さ (m)
///
/// # Safety
/// terrain_generate で作った有効なポインタを渡すこと。
#[no_mangle]
pub unsafe extern "C" fn terrain_sea(t: *const Terrain) -> f32 {
    (*t).sea
}

/// # Safety
/// terrain_generate で作ったポインタを1回だけ渡すこと。
#[no_mangle]
pub unsafe extern "C" fn terrain_free(t: *mut Terrain) {
    drop(Box::from_raw(t));
}
