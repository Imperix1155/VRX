//! Pill words must match VRX 1's, in both languages and under every
//! "Instance labels" setting.

#![allow(clippy::unwrap_used)]

use serde_json::Value;
use vrx_core::{Access, InstanceAccess, Platform};
use vrx_platforms::{chilloutvr, vrchat};
use vrx_ui::labels::{self, AccessWords, Language};

fn assert_words(access: InstanceAccess, expected: &Value) {
    for (setting, words) in [
        ("vrchat", AccessWords::Of(Platform::VrChat)),
        ("platform-native", AccessWords::PerPlatform),
        ("chilloutvr", AccessWords::Of(Platform::ChilloutVr)),
    ] {
        for (code, language) in [("en", Language::English), ("ja", Language::Japanese)] {
            assert_eq!(
                labels::access(access, words, language),
                expected["labels"][setting][code],
                "{access:?}, {setting}, {code}"
            );
        }
    }
}

#[test]
fn instance_words_match_vrx_1() {
    let vrchat: Vec<Value> = serde_json::from_str(include_str!(
        "../../vrx-platforms/tests/fixtures/vrchat-locations.json"
    ))
    .unwrap();
    for row in vrchat {
        if let Some(location) = vrchat::parse_location(row["input"].as_str().unwrap()) {
            assert_words(location.access.on(Platform::VrChat), &row["instance"]);
        }
    }

    let chilloutvr: Vec<Value> = serde_json::from_str(include_str!(
        "../../vrx-platforms/tests/fixtures/chilloutvr-privacy.json"
    ))
    .unwrap();
    for row in chilloutvr {
        let access = match row["input"].as_str() {
            Some(name) => chilloutvr::access_from_name(name),
            None => row["input"]
                .as_i64()
                .map_or(Access::Unknown, chilloutvr::access_from_code),
        };
        assert_words(access.on(Platform::ChilloutVr), &row);
    }
}

#[test]
fn a_new_vrx_speaks_the_language_of_the_computer() {
    let first = |names: &[&str]| Language::first_of(names.iter().map(|name| (*name).to_owned()));
    for japanese in ["ja", "ja-JP", "ja_JP.UTF-8", "JA-Jpan-JP"] {
        assert_eq!(first(&[japanese, "en-US"]), Some(Language::Japanese));
    }
    assert_eq!(first(&["en-GB", "ja-JP"]), Some(Language::English));
    // The first that VRX has, whatever stands before it.
    assert_eq!(
        first(&["de-DE", "ja-JP", "en-US"]),
        Some(Language::Japanese)
    );
    // Javanese is not Japanese.
    assert_eq!(first(&["jav-ID", "C", ""]), None);
}
