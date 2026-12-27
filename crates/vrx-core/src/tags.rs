//! Every tag VRX can show as a pill.
//!
//! To add one, add a line to [`TAGS`]. The pill's color comes from its family.

/// What a tag is about. The family picks the pill's color.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TagFamily {
    Language,
    /// The mood of an instance. VRChat sends the names, so they are not listed
    /// in [`TAGS`]; the UI builds those pills from the name it was sent.
    Vibe,
    /// AI use disclosed by the platform.
    Ai,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TagDef {
    /// The id the platform sends.
    pub id: &'static str,
    pub label: &'static str,
    pub family: TagFamily,
}

const fn language(id: &'static str, label: &'static str) -> TagDef {
    TagDef {
        id,
        label,
        family: TagFamily::Language,
    }
}

/// Languages are BCP-47 tags, named in their own language. VRChat's AI labels
/// join this table once the ids it sends are confirmed (docs/DECISIONS.md).
pub const TAGS: &[TagDef] = &[
    language("en", "English"),
    language("ja", "日本語"),
    language("ko", "한국어"),
    language("zh", "中文"),
    language("es", "Español"),
    language("pt", "Português"),
    language("fr", "Français"),
    language("de", "Deutsch"),
    language("it", "Italiano"),
    language("nl", "Nederlands"),
    language("pl", "Polski"),
    language("ru", "Русский"),
    language("uk", "Українська"),
    language("tr", "Türkçe"),
    language("th", "ไทย"),
];

/// The tag for an id the platform sent. `pt-BR` falls back to `pt`.
pub fn find_tag(id: &str) -> Option<&'static TagDef> {
    let by_id = |id: &str| TAGS.iter().find(|tag| tag.id.eq_ignore_ascii_case(id));
    by_id(id).or_else(|| by_id(id.split('-').next()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_tags_by_id_and_by_language_without_region() {
        assert_eq!(find_tag("ja").unwrap().label, "日本語");
        assert_eq!(find_tag("pt-BR").unwrap().label, "Português");
        assert_eq!(find_tag("xx"), None);
        assert_eq!(find_tag(""), None);
    }

    #[test]
    fn ids_are_unique() {
        for (index, tag) in TAGS.iter().enumerate() {
            assert!(TAGS[index + 1..].iter().all(|other| other.id != tag.id));
        }
    }
}
