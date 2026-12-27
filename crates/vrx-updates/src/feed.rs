//! What the page with all releases says, and the list that comes with each.

use base64::{Engine, prelude::BASE64_STANDARD};

use crate::{
    packed::{PRINT_LENGTH, Packed},
    version::Version,
};

/// The version that a release is called by. The `v` before it is not one of its own.
pub fn version_of(tag: &str) -> Option<Version> {
    tag.strip_prefix('v').unwrap_or(tag).parse().ok()
}

/// The names of the releases on the page. `before` is what the address of each begins
/// with. Whoever writes about a release cannot put an address there: it says `&quot;`.
pub fn tags<'a>(page: &'a str, before: &str) -> Vec<&'a str> {
    let begins = format!("href=\"{before}");
    let parts = page.split(begins.as_str()).skip(1);
    parts
        .filter_map(|part| Some(part.split_once('"')?.0))
        .collect()
}

/// A name that is one, and leads nowhere.
fn is_name(text: &str) -> bool {
    let fits = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.');
    let begins = text.bytes().next();
    begins.is_some_and(|byte| byte.is_ascii_alphanumeric()) && text.bytes().all(fits)
}

fn print(text: &str) -> Option<[u8; PRINT_LENGTH]> {
    BASE64_STANDARD.decode(text).ok()?.try_into().ok()
}

/// Reads the list of files, which the tool that packs VRX writes. `None` when it is not
/// what that one writes.
pub fn read(list: &str) -> Option<(Version, Vec<Packed>)> {
    let mut version = None;
    let mut files: Vec<[Option<&str>; 3]> = Vec::new();
    let mut is_in_files = false;
    for line in list.lines() {
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim().trim_matches(['\'', '"']);
        if !name.starts_with([' ', '-']) {
            is_in_files = name == "files";
            if name == "version" {
                version = Some(value);
            }
            continue;
        }
        if !is_in_files {
            continue;
        }
        let name = name.trim_start();
        if let Some(name) = name.strip_prefix("- ") {
            files.push([None; 3]);
            keep(files.last_mut()?, name.trim_start(), value);
        } else {
            keep(files.last_mut()?, name, value);
        }
    }
    let files = files.into_iter().map(|[name, size, sha]| {
        Some(Packed {
            name: name.filter(|name| is_name(name))?.to_owned(),
            size: size?.parse().ok()?,
            print: print(sha?)?,
        })
    });
    let files: Option<Vec<Packed>> = files.collect();
    Some((version?.parse().ok()?, files?))
}

fn keep<'a>([name, size, print]: &mut [Option<&'a str>; 3], what: &str, value: &'a str) {
    match what {
        "url" => *name = Some(value),
        "size" => *size = Some(value),
        "sha512" => *print = Some(value),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_reads_which_releases_there_are() {
        let page = r#"
            <link type="text/html" rel="alternate" href="https://example.com/vrx/releases"/>
            <entry><link rel="alternate" href="https://example.com/vrx/releases/tag/v2.0.1"/>
              <content>href=&quot;https://example.com/vrx/releases/tag/v9.9.9&quot;</content>
            </entry>
            <entry><link href="https://example.com/vrx/releases/tag/2.0.0-dev.3"/></entry>
            <entry><link href="https://example.com/other/releases/tag/v3.0.0"/></entry>
            <entry><link href="https://example.com/vrx/releases/tag/preview"/></entry>"#;
        let tags = tags(page, "https://example.com/vrx/releases/tag/");
        assert_eq!(tags, ["v2.0.1", "2.0.0-dev.3", "preview"]);
        let versions: Vec<_> = tags.into_iter().filter_map(version_of).collect();
        let versions: Vec<_> = versions.iter().map(ToString::to_string).collect();
        assert_eq!(versions, ["2.0.1", "2.0.0-dev.3"]);
        assert!(super::tags("nothing", "https://example.com").is_empty());
    }

    /// As the tool writes it, with other names and numbers.
    fn list() -> String {
        let print = BASE64_STANDARD.encode([7; PRINT_LENGTH]);
        format!(
            "version: 2.0.1\n\
             files:\n\
             \x20 - url: vrx-2.0.1-x86_64.AppImage\n\
             \x20   sha512: {print}\n\
             \x20   size: 1234\n\
             \x20   blockMapSize: 99\n\
             \x20 - url: 'vrx_2.0.1_amd64.deb'\n\
             \x20   sha512: {print}\n\
             \x20   size: 5\n\
             path: vrx-2.0.1-x86_64.AppImage\n\
             sha512: {print}\n\
             releaseDate: '2026-12-01T22:55:24.671Z'\n"
        )
    }

    #[test]
    fn it_reads_which_files_a_release_has() {
        let file = |name: &str, size| Packed {
            name: name.into(),
            size,
            print: [7; PRINT_LENGTH],
        };
        let expected = vec![
            file("vrx-2.0.1-x86_64.AppImage", 1234),
            file("vrx_2.0.1_amd64.deb", 5),
        ];
        let version = "2.0.1".parse().unwrap();
        assert_eq!(read(&list()), Some((version, expected)));
        let from_windows = list().replace('\n', "\r\n");
        assert_eq!(read(&from_windows), read(&list()));
    }

    #[test]
    fn an_odd_list_is_none() {
        for (from, to) in [
            ("version: 2.0.1", "version: soon"),
            ("version: 2.0.1", ""),
            ("vrx_2.0.1_amd64.deb", "../vrx.deb"),
            ("vrx_2.0.1_amd64.deb", "https://example.com/vrx.deb"),
            ("vrx_2.0.1_amd64.deb", ""),
            ("vrx_2.0.1_amd64.deb", ".."),
            ("    size: 5\n", ""),
            ("size: 5", "size: -5"),
            ("BwcH", "Bw"),
        ] {
            assert_eq!(read(&list().replacen(from, to, 1)), None, "{from} → {to}");
        }
        assert_eq!(read(""), None);
        assert_eq!(read("files:\n    size: 5\nversion: 2.0.0"), None);
    }
}
