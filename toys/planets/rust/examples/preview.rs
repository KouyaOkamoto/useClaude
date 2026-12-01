//! 地形を画像（PPM）にして確かめる: cargo run --release --example preview -- <seed> <型> > out.ppm
//! 型: temperate / desert / alien / ice / ocean / volcanic / barren
use terrain::{generate, Params};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let seed: u32 = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(1);
    let kind = args.get(2).map(String::as_str).unwrap_or("temperate");
    let n = 1024;
    let mut p = Params {
        amp: 520.0, rough: 0.52, ridge: 0.8, warp: 0.7, terrace: 0.0, erosion: 0.32, islands: 0.2,
        volcanoes: 0.0, craters: 0.0, canyons: 0.0, dunes: 0.0, pillars: 0.0, alpine: 0.5, rivers: 1.0,
        water_frac: 0.35, lava: 0.0, plateau: 0.0, thermal: 0.3,
    };
    match kind {
        "desert" => { p.terrace = 0.85; p.canyons = 0.8; p.dunes = 0.8; p.plateau = 0.7; p.erosion = 0.08; p.rivers = 0.0; p.water_frac = 0.05; p.thermal = 0.0; p.pillars = 0.4; }
        "alien" => { p.pillars = 0.8; p.islands = 0.5; p.terrace = 0.3; }
        "ice" => { p.alpine = 1.0; p.amp = 700.0; p.rivers = 0.5; }
        "ocean" => { p.islands = 1.0; p.water_frac = 0.62; p.volcanoes = 2.0; }
        "volcanic" => { p.volcanoes = 4.0; p.lava = 1.0; p.craters = 6.0; p.rivers = 0.0; p.water_frac = 0.1; }
        "barren" => { p.craters = 120.0; p.erosion = 0.05; p.rivers = 0.0; p.water_frac = 0.0; p.ridge = 0.4; }
        _ => {}
    }
    let t0 = std::time::Instant::now();
    let t = generate(seed, n, 12000.0, &p);
    eprintln!("{:?} features={:?}", t0.elapsed(), t.features.chunks(8).map(|f| (f[0] as i32, f[1] as i32, f[2] as i32, f[3] as i32)).collect::<Vec<_>>());
    let (mut lo, mut hi) = (f32::MAX, f32::MIN);
    for &v in &t.heights { lo = lo.min(v); hi = hi.max(v); }
    print!("P6\n{} {}\n255\n", n, n);
    let mut out = Vec::with_capacity(n * n * 3);
    for k in 0..n * n {
        let o = k * 4;
        let (nx, nz) = (t.map[o] as f32 / 127.5 - 1.0, t.map[o + 1] as f32 / 127.5 - 1.0);
        let ny = (1.0 - nx * nx - nz * nz).max(0.0).sqrt();
        let light = (nx * -0.5 + ny * 0.7 + nz * -0.5).max(0.0) * 0.8 + 0.2;
        let e = (t.heights[k] - t.sea) / (hi - t.sea).max(1.0);
        let mut c = if e < 0.0 { [40.0, 70.0, 120.0] } else { [90.0 + 140.0 * e, 130.0 + 90.0 * e, 70.0 + 160.0 * e] };
        if t.water[k] > t.heights[k] + 0.1 && t.heights[k] >= t.sea - 0.5 { c = [60.0, 130.0, 220.0]; }
        if t.map[o + 3] > 0 { c = [255.0, 90.0, 20.0]; }
        for v in c { out.push((v * light).min(255.0) as u8); }
    }
    use std::io::Write;
    std::io::stdout().write_all(&out).unwrap();
}
