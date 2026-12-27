//! Icons, as an enum: a name that is not listed here does not compile.

use gpui::{App, IntoElement, RenderOnce, Styled, Window, svg};

use crate::{style::TokenStyle, tokens::*};

/// Every icon VRX has. To add one, add a name and its drawing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Icon {
    Dashboard,
    Friends,
    Hot,
    Activity,
    Inbox,
    Explore,
    Search,
    Groups,
    Avatars,
    Settings,
    Bell,
    BellOff,
    Star,
    StarFilled,
    Play,
    Download,
    Close,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Plus,
    Minus,
    Help,
    Info,
    External,
    Link,
    Refresh,
    Grip,
    Home,
    Like,
    Dislike,
    Copy,
}

impl Icon {
    pub const ALL: [Self; 33] = [
        Self::Dashboard,
        Self::Friends,
        Self::Hot,
        Self::Activity,
        Self::Inbox,
        Self::Explore,
        Self::Search,
        Self::Groups,
        Self::Avatars,
        Self::Settings,
        Self::Bell,
        Self::BellOff,
        Self::Star,
        Self::StarFilled,
        Self::Play,
        Self::Download,
        Self::Close,
        Self::Check,
        Self::ChevronDown,
        Self::ChevronLeft,
        Self::ChevronRight,
        Self::Plus,
        Self::Minus,
        Self::Help,
        Self::Info,
        Self::External,
        Self::Link,
        Self::Refresh,
        Self::Grip,
        Self::Home,
        Self::Like,
        Self::Dislike,
        Self::Copy,
    ];

    /// The drawing, on a 24 by 24 sheet.
    const fn drawing(self) -> &'static str {
        match self {
            Self::Dashboard => {
                r#"<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="11" width="7" height="10" rx="1.5"/><rect x="3" y="15" width="7" height="6" rx="1.5"/>"#
            }
            Self::Friends => {
                r#"<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c0-3 2.4-5 5.5-5s5.5 2 5.5 5"/><path d="M16 6.6a3 3 0 0 1 0 5.8"/><path d="M16.6 14c2.3.2 3.9 2 3.9 4.4"/>"#
            }
            Self::Hot => {
                r#"<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.4-5.4 3.6-8.3.5 1.9 1.6 3 2.7 3.6C12 7 13 4.6 15 3c.2 3 3.5 5.6 3.5 10.6C18.5 18.2 15.9 21 12 21Z"/><path d="M12 21c-1.6 0-2.8-1.2-2.8-2.9 0-1.6 1.2-2.6 2-4 .9 1.4 3.6 2.3 3.6 4.4 0 1.5-1.2 2.5-2.8 2.5Z"/>"#
            }
            Self::Activity => r#"<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>"#,
            Self::Inbox => {
                r#"<path d="M4 13.5 6.6 5.6A2 2 0 0 1 8.5 4.2h7a2 2 0 0 1 1.9 1.4L20 13.5"/><path d="M4 13.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4.5h-4.6l-1.2 2.3h-4.4l-1.2-2.3Z"/>"#
            }
            Self::Explore => {
                r#"<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17"/>"#
            }
            Self::Search => r#"<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>"#,
            Self::Groups => {
                r#"<circle cx="12" cy="8" r="3"/><circle cx="5" cy="10" r="2.2"/><circle cx="19" cy="10" r="2.2"/><path d="M6.5 20c0-3.2 2.4-5.5 5.5-5.5s5.5 2.3 5.5 5.5"/><path d="M2 19c0-2.3 1.4-4 3.4-4.3M22 19c0-2.3-1.4-4-3.4-4.3"/>"#
            }
            Self::Avatars => {
                r#"<path d="M8.2 3.5 3.5 6.2l1.9 3.7 2.4-1.1v11.7h8.4V8.8l2.4 1.1 1.9-3.7-4.7-2.7c-.6 1.5-2 2.4-3.8 2.4s-3.2-.9-3.8-2.4Z"/>"#
            }
            Self::Settings => {
                r#"<path d="M4 8h2.6M11.4 8H20M4 16h8.6M17.4 16H20"/><circle cx="9" cy="8" r="2.4"/><circle cx="15" cy="16" r="2.4"/>"#
            }
            Self::Bell => {
                r#"<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15Z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>"#
            }
            Self::BellOff => {
                r#"<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15Z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/><path d="M4 4l16 16"/>"#
            }
            Self::Star => {
                r#"<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z"/>"#
            }
            Self::StarFilled => {
                r##"<path fill="#000" d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z"/>"##
            }
            Self::Play => r#"<path d="M7 4.5v15l12-7.5Z"/>"#,
            Self::Download => r#"<path d="M12 4v12m-5-5 5 5 5-5M5 20.5h14"/>"#,
            Self::Close => r#"<path d="m5 5 14 14M19 5 5 19"/>"#,
            Self::Check => r#"<path d="m5 12.5 4.5 4.5L19 7"/>"#,
            Self::ChevronDown => r#"<path d="m5 9 7 7 7-7"/>"#,
            Self::ChevronLeft => r#"<path d="m15 5-7 7 7 7"/>"#,
            Self::ChevronRight => r#"<path d="m9 5 7 7-7 7"/>"#,
            Self::Plus => r#"<path d="M12 5v14M5 12h14"/>"#,
            Self::Minus => r#"<path d="M5 12h14"/>"#,
            Self::Help => {
                r##"<path d="M8.4 9a3.7 3.7 0 1 1 5.5 3.3c-1.2.7-1.9 1.4-1.9 2.7"/><circle cx="12" cy="18.6" r=".5" fill="#000"/>"##
            }
            Self::Info => {
                r##"<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".4" fill="#000"/>"##
            }
            Self::External => {
                r#"<path d="M13 4h7v7M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>"#
            }
            Self::Link => {
                r#"<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>"#
            }
            Self::Refresh => {
                r#"<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9.4"/><path d="M20 4.5v4.9h-4.9"/>"#
            }
            Self::Grip => {
                r##"<g fill="#000"><circle cx="9" cy="5.5" r=".7"/><circle cx="15" cy="5.5" r=".7"/><circle cx="9" cy="12" r=".7"/><circle cx="15" cy="12" r=".7"/><circle cx="9" cy="18.5" r=".7"/><circle cx="15" cy="18.5" r=".7"/></g>"##
            }
            Self::Home => {
                r#"<path d="m3.5 11 8.5-7 8.5 7"/><path d="M5.8 9.4V20h12.4V9.4"/><path d="M10 20v-5.5h4V20"/>"#
            }
            Self::Like => {
                r#"<path d="M8 11l3.6-7.4c1.4 0 2.4 1 2.4 2.5v3.6h4.3c1.2 0 2.1 1.1 1.9 2.3l-1.1 6.3c-.2 1-1 1.7-2 1.7H8"/><path d="M8 11H4.2v9H8Z"/>"#
            }
            Self::Copy => {
                r#"<rect x="9" y="9" width="11.5" height="11.5" rx="2"/><path d="M5.2 15H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h8.5A1.5 1.5 0 0 1 15 5v.2"/>"#
            }
            Self::Dislike => {
                r#"<g transform="matrix(1 0 0 -1 0 24)"><path d="M8 11l3.6-7.4c1.4 0 2.4 1 2.4 2.5v3.6h4.3c1.2 0 2.1 1.1 1.9 2.3l-1.1 6.3c-.2 1-1 1.7-2 1.7H8"/><path d="M8 11H4.2v9H8Z"/></g>"#
            }
        }
    }
}

/// An icon in the color of the words around it.
pub fn icon(icon: Icon) -> IconPiece {
    IconPiece {
        icon,
        size: IconSize::Small,
        line: ICON_LINE,
    }
}

#[derive(IntoElement)]
pub struct IconPiece {
    icon: Icon,
    size: IconSize,
    line: f32,
}

impl IconPiece {
    pub fn sized(mut self, size: IconSize) -> Self {
        self.size = size;
        self
    }

    /// Thicker lines, for a sign that has to be found quickly.
    pub fn bold(mut self) -> Self {
        self.line = ICON_LINE_BOLD;
        self
    }
}

impl RenderOnce for IconPiece {
    fn render(self, window: &mut Window, _cx: &mut App) -> impl IntoElement {
        // Only what is drawn counts: GPUI paints it in the text's color.
        let drawing = format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="{}" stroke-linecap="round" stroke-linejoin="round">{}</svg>"##,
            self.line,
            self.icon.drawing()
        );
        svg()
            .data(drawing.as_bytes())
            .icon_size(self.size)
            .text_color(window.text_style().color)
    }
}
