//! What VRX draws pixel by pixel: the aurora every window sits on, two glows in
//! the colors of the platforms that are on, and the light on and around glass.
//!
//! GPUI has no radial gradients, so VRX draws each once per look as a small
//! picture and lets the GPU stretch it.

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex, PoisonError},
};

use gpui::{
    App, Bounds, Corners, IntoElement, ObjectFit, ParentElement, Pixels, RenderImage, RenderOnce,
    Styled, StyledImage, Window, canvas, div, img, point, px, size,
};
use image::{Frame, ImageBuffer, Rgba};
use vrx_core::Platform;

use crate::{
    Mode, Ui,
    tokens::{
        BORDER, CANVAS, CANVAS_BOTTOM, CANVAS_TOP, Color, GLOW_FIRST_AT, GLOW_LAST_AT, Glow,
        LIGHT_FROM, LIGHT_POOL, LIGHT_POOL_REACH, LIGHT_TO, Radius, Shadow, WISP_FADE,
        WISP_FIRST_AT, WISP_LAST_AT, WISP_REACH, brand,
    },
};

/// How finely the aurora is drawn. It is stretched to the window.
const WIDTH: u32 = 900;
const HEIGHT: u32 = 670;

/// The light's own picture is square and small: it has no detail to lose.
const LIGHT_SIZE: u32 = 128;

/// Fills its parent, which must be `relative()`. The user's own picture is under it,
/// if there is one.
#[derive(IntoElement)]
pub struct Aurora;

impl RenderOnce for Aurora {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let ui = cx.global::<Ui>();
        let layer = || div().absolute().inset_0();
        let picture = ui.background.clone().map(|picture| {
            let picture = img(picture).size_full().object_fit(ObjectFit::Cover);
            let fade = layer().bg(ui.color(ui.fade.color()));
            layer().child(picture).child(fade)
        });
        let glow = stretched(aurora(Look::of(ui)), 0.0);
        layer().children(picture).child(glow)
    }
}

/// A picture that fills its parent, whatever shape that is. A stretched
/// picture's outermost pixels mix with whatever sits beside it in GPU memory, so
/// one pixel all around stays out of sight.
fn stretched(picture: Arc<RenderImage>, corner: f32) -> impl IntoElement {
    let paint = move |bounds: Bounds<Pixels>, (), window: &mut Window, _: &mut App| {
        let pixels = picture.size(0);
        let grow = |length: Pixels, pixels: i32| length / (pixels - 2) as f32;
        let edge = point(
            grow(bounds.size.width, pixels.width.into()),
            grow(bounds.size.height, pixels.height.into()),
        );
        let whole = Bounds::from_corners(bounds.origin - edge, bounds.bottom_right() + edge);
        let corners = Corners::all(px(corner));
        // Without room for the picture there is none, which is fine.
        drop(window.paint_image(bounds, whole, corners, 0.0, picture.clone(), 0, false));
    };
    canvas(|_, _, _| {}, paint).absolute().inset_0()
}

/// Everything the picture depends on.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Look {
    mode: Mode,
    glow: Glow,
    first: Platform,
    last: Platform,
    /// Only the glows, because a picture is under them.
    glows_only: bool,
}

impl Look {
    fn of(ui: &Ui) -> Self {
        let (first, last) = ui.platforms.ends();
        Self {
            mode: ui.mode,
            glow: ui.glow,
            first,
            last,
            glows_only: ui.background.is_some(),
        }
    }
}

fn aurora(look: Look) -> Arc<RenderImage> {
    static DRAWN: LazyLock<Mutex<HashMap<Look, Arc<RenderImage>>>> = LazyLock::new(Mutex::default);
    let mut drawn = DRAWN.lock().unwrap_or_else(PoisonError::into_inner);
    let picture = drawn.entry(look).or_insert_with(|| Arc::new(draw(look)));
    picture.clone()
}

/// One pool of color. Everything is a share of the window or of full strength.
struct Pool {
    at: (f32, f32),
    /// Where it has faded to nothing.
    reach: (f32, f32),
    color: [f32; 3],
    strength: f32,
}

impl Pool {
    fn strength_at(&self, at: (f32, f32)) -> f32 {
        let away = |at: f32, center: f32, reach: f32| (at - center) / reach;
        let distance =
            away(at.0, self.at.0, self.reach.0).hypot(away(at.1, self.at.1, self.reach.1));
        self.strength * (1.0 - distance).max(0.0)
    }
}

/// The glows of a look, the lowest first.
fn pools(look: Look) -> Vec<Pool> {
    let spec = look.glow.spec();
    let percent = |value: u8| f32::from(value) / 100.0;
    let (first, last) = (brand(look.first), brand(look.last));
    let wisp = (WISP_REACH, WISP_FADE);
    let glow = (spec.reach, spec.fade);
    [
        (WISP_LAST_AT, wisp, &last, spec.wisp_of(&last)),
        (WISP_FIRST_AT, wisp, &first, spec.wisp_of(&first)),
        (GLOW_LAST_AT, glow, &last, spec.strength_of(&last)),
        (GLOW_FIRST_AT, glow, &first, spec.strength_of(&first)),
    ]
    .map(|(at, (reach, fade), brand, strength)| Pool {
        at,
        reach: (
            percent(reach.0) * percent(fade),
            percent(reach.1) * percent(fade),
        ),
        color: channels(look.mode.pick(brand.tone.hue).hex),
        strength: percent(look.mode.pick(strength)),
    })
    .into_iter()
    .filter(|pool| pool.strength > 0.0)
    .collect()
}

fn draw(look: Look) -> RenderImage {
    let mode = look.mode;
    let [top, middle, bottom] =
        [CANVAS_TOP, CANVAS, CANVAS_BOTTOM].map(|color| channels(mode.pick(color).hex));
    let pools = pools(look);

    let pixels = ImageBuffer::from_fn(WIDTH, HEIGHT, |x, y| {
        let at = (
            (x as f32 + 0.5) / WIDTH as f32,
            (y as f32 + 0.5) / HEIGHT as f32,
        );
        let mut color = if at.1 < 0.5 {
            mix(top, middle, at.1 * 2.0)
        } else {
            mix(middle, bottom, at.1 * 2.0 - 1.0)
        };
        // How much of what is under it this hides.
        let mut solid = if look.glows_only { 0.0 } else { 1.0 };
        for pool in &pools {
            let amount = pool.strength_at(at);
            let both = amount + solid * (1.0 - amount);
            if both > 0.0 {
                color = mix(color, pool.color, amount / both);
            }
            solid = both;
        }
        // Rounding alone leaves visible bands, so each pixel rounds up or down
        // at random. GPUI wants blue first.
        let grain = grain(x, y);
        let [red, green, blue] = color.map(|channel| (channel + grain) as u8);
        let alpha = (solid * f32::from(u8::MAX) + grain) as u8;
        Rgba([blue, green, red, alpha])
    });
    RenderImage::new(vec![Frame::new(pixels)])
}

/// The light on a piece of glass. Fills the piece, under its content.
#[derive(IntoElement)]
pub(crate) struct GlassLight {
    pub radius: Radius,
    /// Only the pool of light in the corner, for glass that has a color.
    pub corner_only: bool,
}

impl RenderOnce for GlassLight {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let light = light(cx.global::<Ui>().mode, self.corner_only);
        stretched(light, self.radius.pixels() - BORDER)
    }
}

fn light(mode: Mode, corner_only: bool) -> Arc<RenderImage> {
    type Lights = HashMap<(Mode, bool), Arc<RenderImage>>;
    static DRAWN: LazyLock<Mutex<Lights>> = LazyLock::new(Mutex::default);
    let mut drawn = DRAWN.lock().unwrap_or_else(PoisonError::into_inner);
    let picture = drawn
        .entry((mode, corner_only))
        .or_insert_with(|| Arc::new(draw_light(mode, corner_only)));
    picture.clone()
}

fn draw_light(mode: Mode, corner_only: bool) -> RenderImage {
    let strength = |color: Color| f32::from(color.percent) / 100.0;
    let (from, to) = (mode.pick(LIGHT_FROM), mode.pick(LIGHT_TO));
    let pool = strength(mode.pick(LIGHT_POOL));
    let pixels = ImageBuffer::from_fn(LIGHT_SIZE, LIGHT_SIZE, |x, y| {
        let at = [x, y].map(|step| (step as f32 + 0.5) / LIGHT_SIZE as f32);
        let distance = (at[0] / LIGHT_POOL_REACH.0).hypot(at[1] / LIGHT_POOL_REACH.1);
        let pool = pool * (1.0 - distance).max(0.0);
        let fall = strength(from) + (strength(to) - strength(from)) * (at[0] + at[1]) / 2.0;
        let fall = if corner_only { 0.0 } else { fall };
        let both = pool + fall * (1.0 - pool);
        let [red, green, blue] = channels(from.hex).map(|channel| channel as u8);
        let alpha = (both * 255.0 + grain(x, y)).min(255.0) as u8;
        Rgba([blue, green, red, alpha])
    });
    RenderImage::new(vec![Frame::new(pixels)])
}

/// The shadow around a piece of glass. GPUI's own is also under the piece, where
/// glass would show it, so this one has a hole the shape of the piece.
#[derive(IntoElement)]
pub(crate) struct GlassShadow {
    pub shadow: Shadow,
    pub radius: Radius,
}

impl RenderOnce for GlassShadow {
    fn render(self, _window: &mut Window, cx: &mut App) -> impl IntoElement {
        let color = cx.global::<Ui>().mode.pick(self.shadow.color);
        let paint = move |piece, (), window: &mut Window, _: &mut App| {
            paint_shadow(piece, self.radius, self.shadow, color, window);
        };
        canvas(|_, _, _| {}, paint).absolute().inset(px(-BORDER))
    }
}

/// Everything a shadow's picture depends on, in the screen's own pixels.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Cast {
    width: u32,
    height: u32,
    corner: u32,
    blur: u32,
    down: u32,
    reach: u32,
    color: Color,
}

/// Part of a shadow's picture, and where it goes: from, length.
struct Slice {
    of: (u32, u32),
    to: (u32, u32),
    stretched: bool,
}

/// A long edge looks the same all along, so its picture is short and only its
/// middle is stretched. Returns the picture's length without what is around the
/// piece, and its parts.
fn slices(length: u32, end: u32, reach: u32) -> (u32, Vec<Slice>) {
    const MIDDLE: u32 = 4;
    let short = end * 2 + MIDDLE;
    let whole = |from, to, length| Slice {
        of: (from, length),
        to: (to, length),
        stretched: false,
    };
    if length <= short {
        return (length, vec![whole(0, 0, length + reach * 2)]);
    }
    // The stretched part keeps clear of its neighbors, which it would blend in.
    let first = reach + end + 1;
    let rest = first + MIDDLE - 2;
    let middle = Slice {
        of: (first, MIDDLE - 2),
        to: (first, length - short + MIDDLE - 2),
        stretched: true,
    };
    let last = whole(rest, rest + length - short, short + reach * 2 - rest);
    (short, vec![whole(0, 0, first), middle, last])
}

fn paint_shadow(
    piece: Bounds<Pixels>,
    radius: Radius,
    shadow: Shadow,
    color: Color,
    window: &mut Window,
) {
    let scale = window.scale_factor();
    let piece = window.pixel_snap_bounds(piece);
    let steps = |length: Pixels| (f32::from(length) * scale).round() as u32;
    let (width, height) = (steps(piece.size.width), steps(piece.size.height));
    // GPUI and this file measure blur as half of what CSS calls blur.
    let (blur, down) = (steps(px(shadow.blur / 2.0)), steps(px(shadow.down)));
    let corner = steps(px(radius.pixels())).min(width.min(height) / 2);
    let (reach, end) = (blur * 3 + down, corner + blur * 3 + down);
    let (pictured_width, across) = slices(width, end, reach);
    let (pictured_height, along) = slices(height, end, reach);
    let picture = shadow_picture(Cast {
        width: pictured_width,
        height: pictured_height,
        corner,
        blur,
        down,
        reach,
        color,
    });

    // Where a part lands, and where the whole picture would be for that.
    let place = |slice: &Slice, start: Pixels, pictured: u32| {
        let start = start - px(reach as f32 / scale);
        let times = slice.to.1 as f32 / slice.of.1 as f32;
        let from = start + px(slice.to.0 as f32 / scale);
        let origin = from - px(slice.of.0 as f32 * times / scale);
        let whole = px((pictured + reach * 2) as f32 * times / scale);
        ((from, px(slice.to.1 as f32 / scale)), (origin, whole))
    };
    for across in &across {
        for along in &along {
            if across.stretched && along.stretched {
                continue; // The middle of the hole.
            }
            let (x, whole_x) = place(across, piece.left(), pictured_width);
            let (y, whole_y) = place(along, piece.top(), pictured_height);
            let bounds = |x: (Pixels, Pixels), y: (Pixels, Pixels)| {
                Bounds::new(point(x.0, y.0), size(x.1, y.1))
            };
            // Without room for the picture there is no shadow, which is fine.
            drop(window.paint_image(
                bounds(x, y),
                bounds(whole_x, whole_y),
                Corners::default(),
                0.0,
                picture.clone(),
                0,
                false,
            ));
        }
    }
}

fn shadow_picture(cast: Cast) -> Arc<RenderImage> {
    static DRAWN: LazyLock<Mutex<HashMap<Cast, Arc<RenderImage>>>> = LazyLock::new(Mutex::default);
    let mut drawn = DRAWN.lock().unwrap_or_else(PoisonError::into_inner);
    let picture = drawn
        .entry(cast)
        .or_insert_with(|| Arc::new(draw_shadow(cast)));
    picture.clone()
}

fn draw_shadow(cast: Cast) -> RenderImage {
    let (width, height) = (cast.width as f32, cast.height as f32);
    let (corner, reach) = (cast.corner as f32, cast.reach as f32);
    let blur = (cast.blur as f32).max(1.0);
    // How far the corner's curve is from the side, this far from the top.
    let curve = |down: f32| {
        let rest = (corner - down).max(0.0);
        corner - (corner * corner - rest * rest).max(0.0).sqrt()
    };
    let shaded = |x: f32, y: f32| {
        let across = |inset: f32| normal((x - inset) / blur) - normal((x - width + inset) / blur);
        let along = |from: f32, to: f32| normal((y - from) / blur) - normal((y - to) / blur);
        let straight = across(0.0) * along(corner, height - corner);
        let curved = (0..cast.corner).map(|row| {
            let row = row as f32;
            let both = along(row, row + 1.0) + along(height - row - 1.0, height - row);
            across(curve(row + 0.5)) * both
        });
        straight + curved.sum::<f32>()
    };

    // A blur has no detail, so a coarse grid over one quarter is enough.
    let step = (blur / 4.0).max(1.0);
    let (columns, rows) = (
        ((width / 2.0 + reach) / step).ceil() as usize + 2,
        ((height / 2.0 + reach) / step).ceil() as usize + 2,
    );
    let grid: Vec<f32> = (0..columns * rows)
        .map(|index| {
            let (column, row) = (index % columns, index / columns);
            shaded(column as f32 * step - reach, row as f32 * step - reach)
        })
        .collect();
    let smooth = |x: f32, y: f32| {
        let (x, y) = (
            (x.min(width - x) + reach).max(0.0) / step,
            (y.min(height - y) + reach).max(0.0) / step,
        );
        let at =
            |column: usize, row: usize| grid[row.min(rows - 1) * columns + column.min(columns - 1)];
        let (column, row) = (x as usize, y as usize);
        let (right, below) = (x.fract(), y.fract());
        let line = |row| at(column, row) * (1.0 - right) + at(column + 1, row) * right;
        line(row) * (1.0 - below) + line(row + 1) * below
    };

    let [red, green, blue] = channels(cast.color.hex).map(|channel| channel as u8);
    let strength = f32::from(cast.color.percent) / 100.0 * 255.0;
    let size = (cast.width + cast.reach * 2, cast.height + cast.reach * 2);
    let pixels = ImageBuffer::from_fn(size.0, size.1, |column, row| {
        let (x, y) = (column as f32 + 0.5 - reach, row as f32 + 0.5 - reach);
        let past = |at: f32, length: f32| (at - length / 2.0).abs() - length / 2.0 + corner;
        let (past_x, past_y) = (past(x, width), past(y, height));
        let outside = past_x.max(0.0).hypot(past_y.max(0.0)) + past_x.max(past_y).min(0.0) - corner;
        let shown = (outside + 0.5).clamp(0.0, 1.0);
        let shade = smooth(x, y - cast.down as f32) * strength;
        let alpha = (shade * shown + grain(column, row)) as u8;
        Rgba([blue, green, red, if shown > 0.0 { alpha } else { 0 }])
    });
    RenderImage::new(vec![Frame::new(pixels)])
}

/// How much of a bell curve lies before `x`, from 0 to 1.
fn normal(x: f32) -> f32 {
    let x = x * std::f32::consts::FRAC_1_SQRT_2;
    let side = x.abs();
    let fall = 1.0 + (0.278_393 + (0.230_389 + 0.078_108 * side * side) * side) * side;
    let tail = 0.5 / (fall * fall * fall * fall);
    if x < 0.0 { tail } else { 1.0 - tail }
}

fn mix(from: [f32; 3], to: [f32; 3], amount: f32) -> [f32; 3] {
    [0, 1, 2].map(|index| from[index] + (to[index] - from[index]) * amount)
}

/// Even, repeatable noise from 0 to 1.
fn grain(x: u32, y: u32) -> f32 {
    let mut hash = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77);
    hash = (hash ^ (hash >> 15)).wrapping_mul(0x2C1B_3C6D);
    hash = (hash ^ (hash >> 12)).wrapping_mul(0x297A_2D39);
    ((hash ^ (hash >> 15)) >> 8) as f32 / 0x0100_0000 as f32
}

fn channels(hex: u32) -> [f32; 3] {
    [hex >> 16, hex >> 8, hex].map(|channel| (channel & 0xFF) as f32)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `tests/readable.rs` checks words on the middle of the strongest glow. Two
    /// pools over each other must not be stronger than that.
    #[test]
    fn nowhere_is_the_glow_stronger_than_in_its_middle() {
        for mode in [Mode::Dark, Mode::Light] {
            for glow in Glow::ALL {
                for (first, last) in Platform::ALL.iter().zip(Platform::ALL.iter().rev()) {
                    let look = Look {
                        mode,
                        glow,
                        first: *first,
                        last: *last,
                        glows_only: true,
                    };
                    let pools = pools(look);
                    let middle = pools.iter().map(|pool| pool.strength).fold(0.0, f32::max);
                    let steps =
                        |count: u16| (0..=count).map(move |at| f32::from(at) / f32::from(count));
                    let strongest = steps(100)
                        .flat_map(|x| steps(100).map(move |y| (x, y)))
                        .map(|at| {
                            let left = pools.iter().map(|pool| 1.0 - pool.strength_at(at));
                            1.0 - left.product::<f32>()
                        })
                        .fold(0.0, f32::max);
                    assert!(strongest <= middle + 0.01, "{mode:?} {glow:?}: {strongest}");
                }
            }
        }
    }
}
