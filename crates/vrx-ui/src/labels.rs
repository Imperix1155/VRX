//! The words for platform values, in every language VRX speaks.
//!
//! Matching on the language and the value together means a missing translation
//! does not compile.

use crate::tokens::Share;
use serde::{Deserialize, Serialize};
use vrx_core::{Access, AccessTier, InstanceAccess, Platform, PolicySpace, Signal, TrustRank};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Language {
    English,
    Japanese,
}

impl Language {
    const ALL: [Self; 2] = [Self::English, Self::Japanese];

    /// How the names begin that computers have for it, such as "ja-JP".
    const fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::Japanese => "ja",
        }
    }

    /// The first of these languages that VRX has. A computer names them, in the order the
    /// user prefers them.
    pub fn first_of(names: impl IntoIterator<Item = String>) -> Option<Self> {
        names.into_iter().find_map(|name| {
            let code = name.split(['-', '_', '.']).next()?.to_ascii_lowercase();
            Self::ALL
                .into_iter()
                .find(|language| language.code() == code)
        })
    }
}

/// Something VRX says, in every language. Leaving one out does not compile.
///
/// `{}` is where a number or a name goes: `words("{} people", "{}人")`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Words {
    english: &'static str,
    japanese: &'static str,
}

pub const fn words(english: &'static str, japanese: &'static str) -> Words {
    Words { english, japanese }
}

impl Words {
    pub const fn in_language(self, language: Language) -> &'static str {
        match language {
            Language::English => self.english,
            Language::Japanese => self.japanese,
        }
    }
}

/// Puts `value` where the words have `{}`.
pub fn fill(words: &str, value: impl std::fmt::Display) -> String {
    words.replacen("{}", &value.to_string(), 1)
}

// What pieces of the kit say by themselves. Pages bring their own words.
pub const CLOSE: Words = words("Close", "閉じる");
pub const PAGES: Words = words("Main navigation", "メインナビゲーション");
pub const CLEAR: Words = words("Clear", "クリア");
pub const FAVORITE: Words = words("Favorite", "お気に入り");
pub const LESS: Words = words("Less", "減らす");
pub const MORE: Words = words("More", "増やす");
/// What a button does, and then to what.
pub const DOES_WITH: Words = words("{}: {}", "{}：{}");
pub const NEW: Words = words("{} new", "新着{}件");
pub const LOADING: Words = words("Loading…", "読み込み中…");
pub const SHOW_MORE: Words = words("Show more", "詳しく表示");
pub const SHOW_LESS: Words = words("Show less", "表示を減らす");
pub const PULL_UP: Words = words(
    "Drag up or click for more",
    "上にドラッグするかクリックで詳しく表示",
);
pub const PULL_DOWN: Words = words(
    "Drag down or click for less",
    "下にドラッグするかクリックで縮小",
);
pub const MONTH_BEFORE: Words = words("Month before", "前の月");
pub const MONTH_AFTER: Words = words("Month after", "次の月");
pub const NARROWER: Words = words("Narrower", "狭くする");
pub const WIDER: Words = words("Wider", "広くする");
pub const WIDTH_OF: Words = words("Width of {}", "{}の幅");
pub const PULL_WIDER: Words = words("Drag to change the width", "ドラッグで幅を変更");
pub const COPY: Words = words("Copy {}", "{}をコピー");
pub const ON: Words = words("On", "オン");
pub const OFF: Words = words("Off", "オフ");
pub const ALL_PLATFORMS: Words = words("ALL", "ALL");
pub const PLATFORM_FILTER: Words = words("Platform filter", "プラットフォームフィルター");
pub const COMPANION: Words = words("Social VR Companion", "Social VR コンパニオン");

/// Whose words instance pills use.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum AccessWords {
    /// One platform's words for every platform.
    Of(Platform),
    /// Each platform's own words.
    PerPlatform,
}

pub const fn signal(signal: Signal, language: Language) -> &'static str {
    use Language::{English, Japanese};
    match (signal, language) {
        (Signal::JoinMe, English | Japanese) => "Join Me",
        (Signal::Online, English) => "Online",
        (Signal::Online, Japanese) => "オンライン",
        (Signal::AskMe, English | Japanese) => "Ask Me",
        (Signal::Busy, English) => "Do Not Disturb",
        (Signal::Busy, Japanese) => "取り込み中",
        (Signal::Active, English) => "Active",
        (Signal::Active, Japanese) => "アクティブ",
        (Signal::Offline, English) => "Offline",
        (Signal::Offline, Japanese) => "オフライン",
    }
}

/// How wide something is.
pub const fn share(share: Share, language: Language) -> &'static str {
    let words = match share {
        Share::Third => words("One third", "3分の1"),
        Share::Half => words("Half", "半分"),
        Share::TwoThirds => words("Two thirds", "3分の2"),
        Share::Full => words("Full width", "全幅"),
    };
    words.in_language(language)
}

/// Trust ranks keep their own names in every language.
pub const fn trust(rank: TrustRank) -> &'static str {
    match rank {
        TrustRank::Visitor => "Visitor",
        TrustRank::NewUser => "New User",
        TrustRank::User => "User",
        TrustRank::KnownUser => "Known User",
        TrustRank::TrustedUser => "Trusted User",
        TrustRank::Nuisance => "Nuisance",
    }
}

pub const fn policy(space: PolicySpace, language: Language) -> &'static str {
    use Language::{English, Japanese};
    match (space, language) {
        (PolicySpace::Public, English) => "Public space",
        (PolicySpace::Public, Japanese) => "公開スペース",
        (PolicySpace::Private, English) => "Private space",
        (PolicySpace::Private, Japanese) => "非公開スペース",
        (PolicySpace::Unknown, English) => "Unknown",
        (PolicySpace::Unknown, Japanese) => "不明",
    }
}

/// The word on an instance pill. Only the wording follows the setting.
pub const fn access(
    instance: InstanceAccess,
    words: AccessWords,
    language: Language,
) -> &'static str {
    use Language::{English, Japanese};
    match (instance.access, language) {
        (Access::Tier(tier), _) => {
            let speaker = match words {
                AccessWords::Of(platform) => platform,
                AccessWords::PerPlatform => instance.platform,
            };
            match speaker {
                Platform::VrChat => shared_word(tier, language),
                Platform::ChilloutVr => chilloutvr_word(tier, language),
            }
        }
        (Access::OfflineInstance, English) => "Offline Instance",
        (Access::OfflineInstance, Japanese) => "オフラインインスタンス",
        (Access::Unknown, English) => "Unknown",
        (Access::Unknown, Japanese) => "不明",
    }
}

/// The words used unless a platform has its own.
const fn shared_word(tier: AccessTier, language: Language) -> &'static str {
    use Language::{English, Japanese};
    match (tier, language) {
        (AccessTier::Public, English) => "Public",
        (AccessTier::Public, Japanese) => "パブリック",
        (AccessTier::FriendsPlus, English | Japanese) => "Friends+",
        (AccessTier::Friends, English) => "Friends",
        (AccessTier::Friends, Japanese) => "フレンド",
        (AccessTier::InvitePlus, English | Japanese) => "Invite+",
        (AccessTier::Invite, English) => "Invite",
        (AccessTier::Invite, Japanese) => "招待のみ",
        (AccessTier::GroupPublic, English) => "Group Public",
        (AccessTier::GroupPublic, Japanese) => "グループ公開",
        (AccessTier::GroupPlus, English | Japanese) => "Group+",
        (AccessTier::Group, English) => "Group",
        (AccessTier::Group, Japanese) => "グループ",
    }
}

const fn chilloutvr_word(tier: AccessTier, language: Language) -> &'static str {
    use Language::{English, Japanese};
    match (tier, language) {
        (AccessTier::Public | AccessTier::Friends | AccessTier::GroupPublic, _) => {
            shared_word(tier, language)
        }
        (AccessTier::FriendsPlus, English) => "Friends of Friends",
        (AccessTier::FriendsPlus, Japanese) => "フレンドのフレンド",
        (AccessTier::InvitePlus, English) => "Everyone Can Invite",
        (AccessTier::InvitePlus, Japanese) => "全員が招待可能",
        (AccessTier::Invite, English) => "Owner Must Invite",
        (AccessTier::Invite, Japanese) => "オーナー招待のみ",
        (AccessTier::GroupPlus, English) => "Friends of Members",
        (AccessTier::GroupPlus, Japanese) => "メンバーのフレンド",
        (AccessTier::Group, English) => "Members Only",
        (AccessTier::Group, Japanese) => "メンバーのみ",
    }
}
