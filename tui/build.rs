//! Takes the texts and the colours of the app into the program, so that neither is written down twice.
use std::{env, fmt::Write, fs, path::Path};

/// The names of `web/styles/tokens.css`, in the order of `Paint` in `src/look.rs`.
const NAMES: [&str; 30] = [
    "low", "lower", "ground", "raised", "lift", "over", "line", "edge", "ink", "soft", "faint", "fire", "fire-text", "on-fire", "tip", "cord", "plus", "plus-row", "plus-word", "minus", "minus-row",
    "minus-word", "code-key", "code-val", "code-fn", "code-type", "series-1", "series-2", "series-3", "series-4",
];

fn main() {
    let out = env::var("OUT_DIR").unwrap();
    let web = Path::new("../web");
    let mut made = String::new();
    texts(&mut made);
    let read = |file: &str| {
        println!("cargo:rerun-if-changed=../web/styles/{file}");
        fs::read_to_string(web.join("styles").join(file)).unwrap_or_else(|_| panic!("web/styles/{file} is not there"))
    };
    let tokens = read("tokens.css");
    let first = colours(&tokens, None);
    let mut palettes = vec![("cinder".to_string(), first.clone())];
    for file in ["palettes.css", "shape-palettes.css"] {
        for block in read(file).split("[data-palette=\"").skip(1) {
            let (name, rest) = block.split_once('"').unwrap();
            palettes.push((name.to_string(), colours(&rest[..rest.find('}').unwrap()], Some(&first))));
        }
    }
    writeln!(made, "pub static PALETTES: [(&str, [[[u8; 3]; 2]; {}]); {}] = {palettes:?};", NAMES.len(), palettes.len()).unwrap();
    println!("cargo:rerun-if-changed=../web/chat/paste.ts");
    let paste = fs::read_to_string(web.join("chat/paste.ts")).unwrap();
    let long_from = paste.split_once("const longFrom = ").and_then(|(_, rest)| rest.split_once(';')).expect("web/chat/paste.ts says from where on a paste is long").0;
    writeln!(made, "pub const LONG_FROM: usize = {long_from};").unwrap();
    println!("cargo:rerun-if-changed=../web/chat/own-tools.ts");
    let own = fs::read_to_string(web.join("chat/own-tools.ts")).unwrap();
    let names = own.split_once("const names = [").and_then(|(_, rest)| rest.split_once("] as const")).expect("web/chat/own-tools.ts names our tools").0;
    let tools: Vec<&str> = names.split('\'').skip(1).step_by(2).collect();
    writeln!(made, "/// The app's own tools.\npub const TOOLS: [&str; {}] = {tools:?};", tools.len()).unwrap();
    // `{:?}` of a String is a literal, and that of a Vec an array, as they are wanted here.
    fs::write(Path::new(&out).join("made.rs"), made).unwrap();
}

fn texts(made: &mut String) {
    for (name, folder) in [("WEB", "../web/words"), ("OWN", "words"), ("SAID", "../protocol/words")] {
        println!("cargo:rerun-if-changed={folder}");
        let mut files: Vec<_> = fs::read_dir(folder).unwrap().filter_map(|one| Some(one.ok()?.path())).filter(|file| file.extension().is_some_and(|end| end == "json")).collect();
        files.sort();
        writeln!(made, "pub static {name}: &[(&str, &str)] = &[").unwrap();
        for file in files {
            println!("cargo:rerun-if-changed={}", file.display());
            let tag = file.file_stem().unwrap().to_str().unwrap();
            writeln!(made, "({tag:?}, include_str!({:?})),", fs::canonicalize(&file).unwrap()).unwrap();
        }
        writeln!(made, "];").unwrap();
    }
    // What the app itself says to an agent stands in the code: a person reads in its place what it means to them.
    println!("cargo:rerun-if-changed=../protocol/orders.ts");
    let code = fs::read_to_string("../protocol/orders.ts").unwrap();
    let written = |line: &str| {
        let text = line.trim().trim_end_matches([',', ';']);
        let text = &text[1..text.len() - 1];
        text.replace("\\n", "\n").replace("\\'", "'").replace("\\`", "`")
    };
    let mend = code.lines().find_map(|line| line.strip_prefix("const mend = ")).map(written).unwrap();
    let orders: Vec<(String, String)> = code.split_once("export const orders = {").unwrap().1.split_once("\n} as const").unwrap().0.lines().filter_map(|line| {
        let (name, text) = line.strip_prefix("  ")?.split_once(": ")?;
        Some((name.to_string(), written(text).replace("${mend}", &mend)))
    }).collect();
    writeln!(made, "pub static ORDERS: &[(&str, &str)] = &{orders:?};").unwrap();
}

/// By day and by night. A palette that says nothing of a name has that of the first one.
fn colours(css: &str, first: Option<&Vec<[[u8; 3]; 2]>>) -> Vec<[[u8; 3]; 2]> {
    let one = |(index, name): (usize, &&str)| {
        let written = css.split_once(&format!("--{name}: light-dark(")).map(|(_, rest)| {
            let mut both = rest.split("oklch(").skip(1).map(|part| rgb(&part[..part.find(')').unwrap()]));
            [both.next().unwrap(), both.next().unwrap()]
        });
        written.or_else(|| first.map(|first| first[index])).unwrap_or_else(|| panic!("--{name} is not there"))
    };
    NAMES.iter().enumerate().map(one).collect()
}

/// `oklch(l c h)` as a screen shows it, by the matrices of CSS Color 4.
fn rgb(text: &str) -> [u8; 3] {
    let part: Vec<f64> = text.split_whitespace().take(3).map(|one| one.parse().unwrap()).collect();
    let (l, a, b) = (part[0], part[1] * part[2].to_radians().cos(), part[1] * part[2].to_radians().sin());
    let cube = |x: f64| x * x * x;
    let (l, m, s) = (cube(l + 0.3963377774 * a + 0.2158037573 * b), cube(l - 0.1055613458 * a - 0.0638541728 * b), cube(l - 0.0894841775 * a - 1.2914855480 * b));
    let linear = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    linear.map(|x| {
        let x = x.clamp(0.0, 1.0);
        let shown = if x <= 0.0031308 { 12.92 * x } else { 1.055 * x.powf(1.0 / 2.4) - 0.055 };
        (shown * 255.0).round() as u8
    })
}
