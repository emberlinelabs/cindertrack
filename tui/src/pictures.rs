//! Pictures as this terminal can draw them: by Kitty's way, by iTerm's, or by Sixel. Everything here is done beside the window, for it takes a while.

use crate::page::{Pictures, base64};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, imageops::FilterType};
use std::io::{Cursor, Write};

/// What is to be sent, and how many columns and rows it takes.
pub struct Drawn {
    pub bytes: Vec<u8>,
    pub columns: u16,
}

/// The id under which Kitty keeps ours: there is one at a time.
const ID: u32 = 717_171;
pub const KITTY_GONE: &[u8] = b"\x1b_Ga=d,d=I,i=717171,q=2\x1b\\";

impl Pictures {
    pub fn can(&self) -> bool {
        (self.kitty || self.iterm || self.sixel) && std::env::var_os("TMUX").is_none()
    }
    fn dots(&self) -> (u32, u32) {
        if self.cell.0 > 0 && self.cell.1 > 0 { (u32::from(self.cell.0), u32::from(self.cell.1)) } else { (9, 18) }
    }
}

fn read(bytes: &[u8]) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    // A small file can claim to be a picture as large as a house.
    let mut limits = Limits::default();
    limits.max_image_width = Some(16_000);
    limits.max_image_height = Some(16_000);
    limits.max_alloc = Some(200 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().ok()
}

/// A picture as it goes into a talk (`mostPicture`, `protocol/events.ts`): no larger than a talk may hold, and turned as it was held. One that is within that
/// stays byte for byte, and so does what cannot be read.
pub fn smaller(name: String, mime: String, bytes: Vec<u8>) -> (String, String, Vec<u8>) {
    const SIDE: u32 = 2000;
    const BYTES: usize = 7_000_000;
    let made = || {
        if !matches!(mime.as_str(), "image/jpeg" | "image/png" | "image/webp") {
            return None;
        }
        let (wide, high) = ImageReader::new(Cursor::new(&bytes)).with_guessed_format().ok()?.into_dimensions().ok()?;
        let longest = wide.max(high);
        // A whole page in one picture: so small nobody could read it.
        if (longest <= SIDE && bytes.len() <= BYTES) || longest > 3 * SIDE {
            return None;
        }
        let mut decoder = ImageReader::new(Cursor::new(&bytes)).with_guessed_format().ok()?.into_decoder().ok()?;
        let held = decoder.orientation().ok();
        let mut picture = DynamicImage::from_decoder(decoder).ok()?;
        if let Some(held) = held {
            picture.apply_orientation(held);
        }
        let picture = if longest > SIDE { picture.resize(SIDE, SIDE, FilterType::Triangle) } else { picture };
        let mut out = Vec::new();
        if mime != "image/jpeg" {
            picture.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).ok()?;
            if out.len() <= BYTES {
                return Some(("png", out));
            }
            out.clear();
        }
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85).encode_image(&picture.to_rgb8()).ok()?;
        Some(("jpg", out))
    };
    let Some((ending, made)) = made() else { return (name, mime, bytes) };
    let stem = name.rsplit_once('.').map_or(name.as_str(), |(stem, _)| stem);
    (format!("{stem}.{ending}"), format!("image/{}", if ending == "jpg" { "jpeg" } else { ending }), made)
}

/// Fits into so many cells, never larger than it is. Nothing: it is no picture we can read.
pub fn draw(bytes: &[u8], can: Pictures, columns: u16, rows: u16) -> Option<Drawn> {
    let picture = read(bytes)?;
    let (wide, high) = can.dots();
    let most = (u32::from(columns) * wide, u32::from(rows) * high);
    let picture = if picture.width() > most.0 || picture.height() > most.1 { picture.resize(most.0.max(1), most.1.max(1), FilterType::Triangle) } else { picture };
    let (columns, rows) = (picture.width().div_ceil(wide) as u16, picture.height().div_ceil(high) as u16);
    let mut out = Vec::new();
    if can.sixel && !can.kitty && !can.iterm {
        sixel(&picture, &mut out);
    } else {
        let mut png = Vec::new();
        picture.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).ok()?;
        let text = base64(&png);
        if can.kitty {
            let mut parts = text.as_bytes().chunks(4096).peekable();
            let mut first = true;
            while let Some(part) = parts.next() {
                let more = u8::from(parts.peek().is_some());
                let head = if first { format!("a=T,f=100,i={ID},q=2,C=1,c={columns},r={rows},m={more}") } else { format!("m={more}") };
                let _ = write!(out, "\x1b_G{head};");
                out.extend_from_slice(part);
                out.extend_from_slice(b"\x1b\\");
                first = false;
            }
        } else {
            let _ = write!(out, "\x1b]1337;File=inline=1;size={};width={columns};height={rows};preserveAspectRatio=1:{text}\x07", png.len());
        }
    }
    Some(Drawn { bytes: out, columns })
}

/// 216 colours and a little unrest between them, which the eye takes for the ones in between.
fn sixel(picture: &DynamicImage, out: &mut Vec<u8>) {
    let picture = picture.to_rgba8();
    let (wide, high) = picture.dimensions();
    let _ = write!(out, "\x1bP0;1q\"1;1;{wide};{high}");
    for colour in 0..216_u32 {
        let part = |of: u32| of % 6 * 20;
        let _ = write!(out, "#{colour};2;{};{};{}", part(colour / 36), part(colour / 6), part(colour));
    }
    const UNREST: [[i32; 4]; 4] = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
    let at = |x: u32, y: u32| -> Option<u8> {
        let [r, g, b, a] = picture.get_pixel(x, y).0;
        let step = |one: u8| ((i32::from(one) * 5 + (UNREST[(y % 4) as usize][(x % 4) as usize] * 16 + 8)) / 255).min(5) as u8;
        (a > 127).then(|| step(r) * 36 + step(g) * 6 + step(b))
    };
    for band in (0..high).step_by(6) {
        let mut colours: Vec<u8> = (0..wide).flat_map(|x| (band..(band + 6).min(high)).filter_map(move |y| Some((x, y)))).filter_map(|(x, y)| at(x, y)).collect();
        colours.sort_unstable();
        colours.dedup();
        for colour in colours {
            let _ = write!(out, "#{colour}");
            let (mut last, mut count) = (0_u8, 0);
            let mut put = |sign: u8, count: u32| {
                let sign = char::from(sign + 63);
                let _ = if count > 3 { write!(out, "!{count}{sign}") } else { write!(out, "{}", sign.to_string().repeat(count as usize)) };
            };
            for x in 0..wide {
                let bits = (0..6).filter(|row| band + row < high && at(x, band + row) == Some(colour)).fold(0_u8, |bits, row| bits | 1 << row);
                if bits != last && count > 0 {
                    put(last, count);
                    count = 0;
                }
                (last, count) = (bits, count + 1);
            }
            put(last, count);
            out.push(b'$');
        }
        out.push(b'-');
    }
    out.extend_from_slice(b"\x1b\\");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_picture_is_made_smaller_and_a_small_one_is_left_alone() {
        let png = |wide, high| { let mut out = Vec::new(); DynamicImage::new_rgb8(wide, high).write_to(&mut Cursor::new(&mut out), ImageFormat::Png).unwrap(); out };
        let small = png(30, 20);
        assert_eq!(smaller("a.png".into(), "image/png".into(), small.clone()), ("a.png".into(), "image/png".into(), small));
        let (name, mime, bytes) = smaller("b.c.webp".into(), "image/webp".into(), png(2500, 100));
        assert_eq!((name.as_str(), mime.as_str()), ("b.c.png", "image/png"));
        assert_eq!(read(&bytes).map(|one| (one.width(), one.height())), Some((2000, 80)));
        assert_eq!(smaller("t".into(), "text/plain".into(), vec![1]).2, [1]);
    }

    fn png(wide: u32, high: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        DynamicImage::new_rgb8(wide, high).write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).unwrap();
        bytes
    }

    #[test]
    fn a_picture_fits_and_is_told_in_the_terminals_own_way() {
        let can = |kitty, iterm, sixel| Pictures { kitty, iterm, sixel, cell: (10, 20) };
        let drawn = draw(&png(400, 400), can(true, false, false), 20, 40).unwrap();
        assert_eq!(drawn.columns, 20);
        assert!(drawn.bytes.starts_with(b"\x1b_Ga=T") && drawn.bytes.ends_with(b"\x1b\\"));
        assert!(draw(&png(30, 30), can(false, true, false), 20, 20).unwrap().bytes.starts_with(b"\x1b]1337;File="));
        let drawn = draw(&png(12, 7), can(false, false, true), 20, 20).unwrap();
        assert!(drawn.bytes.starts_with(b"\x1bP0;1q\"1;1;12;7") && drawn.bytes.ends_with(b"\x1b\\"));
        assert!(draw(b"no picture", can(true, false, false), 9, 9).is_none());
    }
}
