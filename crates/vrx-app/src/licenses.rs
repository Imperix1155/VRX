//! The popup with everything in VRX that others made, and the license of each.

use gpui::{
    App, Context, IntoElement, ParentElement, Render, ScrollHandle, SharedString, Subscription,
    Window,
};
use vrx_licenses::{Licenses, Part, Place};
use vrx_ui::{
    Ui,
    kit::*,
    labels::{Words, fill, words},
    tokens::ControlSize,
};

use crate::{popups, store::Store, words::BACK};

const TITLE: Words = words("Licenses", "ライセンス");
const INTRO: Words = words(
    "VRX is built with {} parts that others made. Press one to read its license.",
    "VRXに含まれる{}個の部品です。選ぶとライセンスを読めます。",
);
const SEARCH: Words = words("Search licenses", "ライセンスを検索");
const NO_MATCH: Words = words("Nothing matches.", "一致するものがありません。");
const LICENSE: Words = words("License", "ライセンス");
const USED_IN: Words = words("Used in", "使用箇所");
const SOURCE: Words = words("Source", "入手元");
const TEXT_OF: Words = words("License text of {}", "{}のライセンス本文");

const fn place(place: Place) -> Words {
    match place {
        Place::Everywhere => words("VRX on Windows and Linux", "WindowsとLinuxのVRX"),
        Place::Windows => words("VRX on Windows", "WindowsのVRX"),
        Place::Linux => words("VRX on Linux", "LinuxのVRX"),
        Place::Installer => words("The installer for Windows", "Windows用インストーラー"),
        Place::AppImage => words("The AppImage for Linux", "Linux用AppImage"),
    }
}

/// What a remark in a program begins with.
const MARK: &str = "//";

/// The part that the user reads about.
struct Reading {
    part: &'static Part,
    said: Vec<SharedString>,
}

pub struct LicenseList {
    search: Typed,
    /// How far down the list is, for whoever comes back to it.
    place: ScrollHandle,
    reading: Option<Reading>,
    _typing: Subscription,
}

impl LicenseList {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let search = Typed::new("", cx);
        let typing = search.redraws(cx);
        Self {
            search,
            place: ScrollHandle::new(),
            reading: None,
            _typing: typing,
        }
    }

    fn read(&mut self, part: Option<&'static Part>, cx: &mut Context<Self>) {
        self.reading = part.map(|part| Reading {
            part,
            said: said_about(part),
        });
        cx.notify();
    }

    fn list(&self, cx: &Context<Self>) -> Dialog {
        let ui = cx.global::<Ui>();
        let parts = &Licenses::here().parts;
        let typed = self.search.text(cx).trim().to_lowercase();
        let found: Vec<_> = parts.iter().filter(|part| matches(part, &typed)).collect();
        let nothing = found.is_empty().then(|| note(ui.say(NO_MATCH)));
        let this = cx.weak_entity();
        let rows = long_list(
            found.into(),
            |_| 0,
            move |part: &&'static Part, _, _| {
                let (this, part) = (this.clone(), *part);
                small_row(full_name(part), part.license.clone()).on_press(
                    format!("license {}", full_name(part)),
                    move |_, _, cx: &mut App| {
                        // It is gone when the popup is.
                        let _ = this.update(cx, |this, cx| this.read(Some(part), cx));
                    },
                )
            },
        );
        popups::closing(ui, ui.say(TITLE))
            .wide()
            .starts_in(&self.search)
            .child(note(fill(ui.say(INTRO), parts.len() - 1)))
            .child(text_field("find", &self.search, ui.say(SEARCH)))
            .child(
                popup_page("licenses")
                    .kept_at(&self.place)
                    .children(nothing)
                    .child(rows),
            )
    }

    fn part(&self, Reading { part, said }: &Reading, cx: &Context<Self>) -> Dialog {
        let ui = cx.global::<Ui>();
        let facts = facts()
            .fact(ui.say(LICENSE), Some(part.license.clone()))
            .fact(ui.say(USED_IN), Some(ui.say(place(part.place))))
            .fact_to_copy(ui.say(SOURCE), part.source.clone(), |source, _, cx| {
                Store::copy(cx, source.to_string());
            });
        let name = full_name(part);
        let back = button("back", ui.say(BACK))
            .kind(ButtonKind::Bare)
            .sized(ControlSize::Large)
            .on_press(cx.listener(|this, _, _, cx| this.read(None, cx)));
        dialog(name.clone(), |_, _, cx| Store::close_top(cx))
            .wide()
            .child(facts)
            .child(
                popup_page(format!("text of {name}"))
                    .text(fill(ui.say(TEXT_OF), &name), said.iter().cloned()),
            )
            .answer(back)
            .answer(popups::close(ui))
    }
}

impl Render for LicenseList {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        match &self.reading {
            Some(reading) => self.part(reading, cx),
            None => self.list(cx),
        }
    }
}

fn full_name(part: &Part) -> String {
    format!("{} {}", part.name, part.version).trim().to_owned()
}

/// Also finds who made it.
fn matches(part: &Part, typed: &str) -> bool {
    let mut said = [&part.name, &part.license].into_iter().chain(&part.notices);
    said.any(|words| words.to_lowercase().contains(typed))
}

fn said_about(part: &Part) -> Vec<SharedString> {
    let texts = &Licenses::here().texts;
    let texts = part.texts.iter().filter_map(|text| texts.get(*text));
    let notices = (!part.notices.is_empty()).then(|| part.notices.join("\n"));
    let said = notices
        .into_iter()
        .chain(texts.flat_map(|text| paragraphs(text)));
    said.map(SharedString::from).collect()
}

/// Some texts were in a program, where each of their lines begins with this.
fn without_mark(line: &str) -> &str {
    match line.strip_prefix(MARK) {
        Some(rest) if rest.is_empty() || rest.starts_with(' ') => rest.trim_start(),
        Some(_) | None => line,
    }
}

/// Texts have lines that end where a page of paper did. Here they end where the popup does,
/// but a list keeps its lines.
fn paragraphs(text: &str) -> Vec<String> {
    /// Whoever wrote a shorter line meant it to end there.
    const FULL_LINE: usize = 50;
    let mut paragraphs = vec![String::new()];
    let mut is_full = false;
    for line in text.lines() {
        let line = without_mark(line.trim());
        let Some(last) = paragraphs.last_mut().filter(|_| !line.is_empty()) else {
            paragraphs.push(String::new());
            continue;
        };
        let mark = line.split(' ').next().unwrap_or_default();
        let is_new =
            ["*", "-", "Copyright"].contains(&mark) || mark.ends_with([')', '.']) && mark.len() < 4;
        if !last.is_empty() {
            last.push(if is_full && !is_new { ' ' } else { '\n' });
        }
        last.push_str(line);
        is_full = line.chars().count() >= FULL_LINE;
    }
    paragraphs.retain(|paragraph| !paragraph.is_empty());
    paragraphs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_goes_on_where_paper_ended() {
        let text = "Redistribution and use in source and binary forms, with\n\
                    or without modification, are permitted:\n\
                    \n\
                    * One condition that is longer than a line of the paper is\n  \
                    goes on here.\n\
                    * Another one.\n\n\n\
                    The end.";
        let said = paragraphs(text);
        assert_eq!(
            said,
            [
                "Redistribution and use in source and binary forms, with or without \
                 modification, are permitted:",
                "* One condition that is longer than a line of the paper is goes on here.\n\
                 * Another one.",
                "The end.",
            ]
        );
    }

    #[test]
    fn a_text_out_of_a_program_reads_like_any_other() {
        let text = "// Redistribution and use in source and binary forms, with or without\n\
                    // modification, are permitted.\n\
                    //\n\
                    // The end. //example.com stays.";
        let said = paragraphs(text);
        assert_eq!(
            said,
            [
                "Redistribution and use in source and binary forms, with or without modification, \
                 are permitted.",
                "The end. //example.com stays.",
            ]
        );
    }

    #[test]
    fn no_word_of_a_text_gets_lost() {
        let words = |text: &str| {
            text.lines()
                .flat_map(|line| without_mark(line.trim()).split_whitespace())
                .map(str::to_owned)
                .collect::<Vec<_>>()
        };
        for text in &Licenses::here().texts {
            assert_eq!(words(&paragraphs(text).join("\n\n")), words(text));
        }
    }

    #[test]
    fn a_part_is_found_by_its_name_its_license_and_who_made_it() {
        let found = |typed: &str| {
            let parts = Licenses::here().parts.iter();
            parts.filter(|part| matches(part, typed)).count()
        };
        assert_eq!(found("vt323"), 1);
        assert!(found("mpl-2.0") >= 1 && found("openssl project") >= 1);
        assert_eq!(found(""), Licenses::here().parts.len());
    }
}
