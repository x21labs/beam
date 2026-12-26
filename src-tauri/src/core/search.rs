use std::{
    cmp::{Ordering as SortOrder, Reverse},
    collections::BinaryHeap,
    path::Path,
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc,
    },
};

use super::{
    ranking::{now_ms, Ranking},
    title::Title,
};
use nucleo_matcher::{
    pattern::{AtomKind, CaseMatching, Normalization, Pattern},
    Config, Matcher, Utf32Str,
};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use specta::Type;

const RESULT_LIMIT: usize = 50;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    App,
    File,
    Folder,
}

impl ItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::File => "file",
            Self::Folder => "folder",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SearchScope {
    All,
    Apps,
    Files,
    Images,
    Audio,
    Videos,
}

#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct ItemRecord {
    pub name: String,
    pub path: String,
    pub kind: ItemKind,
}

#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct SearchItem {
    pub name: String,
    pub path: String,
    pub category: FileCategory,
    #[serde(skip)]
    pub match_tier: MatchTier,
}

#[derive(Serialize, Type)]
pub struct SearchResponse {
    pub query_id: u32,
    pub items: Vec<SearchItem>,
}

mod filters;
use filters::classify_file;
pub use filters::{FileCategory, SearchFilters};

pub struct IndexedItem {
    pub record: ItemRecord,
    pub category: FileCategory,
    pub extension: Option<String>,
    pub modified: std::sync::OnceLock<Option<std::time::SystemTime>>,
    title: Title,
    name_letters: u32,
    path_letters: u32,
}

pub fn prepare(records: Vec<ItemRecord>) -> Vec<Arc<IndexedItem>> {
    let mut items: Vec<_> = records
        .into_iter()
        .map(|record| {
            let extension = if record.kind == ItemKind::File {
                Path::new(&record.path)
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .map(|ext| ext.to_ascii_lowercase())
            } else {
                None
            };
            let category = classify_file(record.kind, extension.as_deref());
            Arc::new(IndexedItem {
                modified: Default::default(),
                name_letters: letters(&record.name),
                path_letters: letters(&record.path),
                title: if record.kind == ItemKind::App {
                    Title::new(&record.name)
                } else {
                    Title::plain(&record.name)
                },
                category,
                extension,
                record,
            })
        })
        .collect();
    sort_items(&mut items);
    items
}

pub fn sort_items(items: &mut [Arc<IndexedItem>]) {
    items.sort_by(|left, right| left.compare(right));
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum MatchTier {
    Path,
    Fuzzy,
    Substring,
    Typo,
    Abbreviation,
    WordPrefix,
    Prefix,
    Word,
    QualifiedExact,
    Exact,
}

impl IndexedItem {
    fn file_stem(&self) -> Option<&str> {
        self.extension.as_ref()?;
        self.title.lower.rsplit_once('.').map(|(stem, _)| stem)
    }

    // Require literal evidence in the basename and the parent path. The
    // scratch buffer is reused across a worker's candidates.
    fn folder_match(&self, words: &[&str], parent: &mut String) -> Option<(MatchTier, u32, u32)> {
        let name = &self.title.lower;
        if words.len() < 2
            || self.record.kind == ItemKind::App
            || !words.iter().any(|word| name.contains(word))
        {
            return None;
        }
        let (path, _) = self.record.path.rsplit_once(['/', '\\'])?;
        parent.clear();
        if path.is_ascii() {
            parent.push_str(path);
            parent.make_ascii_lowercase();
        } else {
            parent.extend(path.chars().flat_map(char::to_lowercase));
        }
        // Try both ends before the general token fallback. A shared word
        // can belong to both names, e.g. "holiday images images".
        let mut best = 0;
        for leaf in std::iter::once(name.as_str()).chain(self.file_stem()) {
            let n = leaf.split_whitespace().count();
            if n == 0 || n >= words.len() {
                continue;
            }
            for (title, phrase) in [
                (&words[..n], &words[n..]),
                (&words[words.len() - n..], &words[..words.len() - n]),
            ] {
                if !leaf.split_whitespace().eq(title.iter().copied())
                    || !phrase.iter().all(|word| parent.contains(word))
                {
                    continue;
                }
                best = best.max(1);
                for (distance, part) in parent.rsplit(['/', '\\']).enumerate() {
                    if part.split_whitespace().eq(phrase.iter().copied()) {
                        best = best.max(3 + 255u32.saturating_sub(distance as u32));
                        break;
                    }
                    if phrase.iter().all(|word| part.contains(word)) {
                        best = best.max(2);
                    }
                }
            }
        }
        if best > 0 {
            return Some((MatchTier::QualifiedExact, best, 0));
        }
        let mut missing = words
            .iter()
            .filter(|word| !name.contains(**word))
            .peekable();
        missing.peek()?;
        if !missing.all(|word| parent.contains(word)) {
            return None;
        }
        let tier = if words.iter().any(|word| name.starts_with(word)) {
            MatchTier::Prefix
        } else {
            MatchTier::Substring
        };
        Some((tier, 1, 0))
    }

    fn compare(&self, other: &Self) -> SortOrder {
        self.title
            .lower
            .cmp(&other.title.lower)
            .then_with(|| self.record.path.cmp(&other.record.path))
    }
}

pub fn in_scope(item: &ItemRecord, roots: &[String]) -> bool {
    item.kind == ItemKind::App
        || roots
            .iter()
            .any(|root| Path::new(&item.path).starts_with(root))
}

// A missing ASCII letter can rule out a fuzzy subsequence. Non-ASCII text
// bypasses the shortcut because Nucleo also normalizes accents.
fn letters(text: &str) -> u32 {
    if !text.is_ascii() {
        return u32::MAX;
    }
    text.bytes()
        .filter(u8::is_ascii_alphabetic)
        .fold(0, |bits, b| bits | (1 << (b & 31)))
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Candidate {
    strong_app: bool,
    tier: MatchTier,
    parent: u32,
    stem: bool,
    score: u64,
    recent: i64,
    app: bool,
    index: Reverse<usize>,
}

// Keep only the best K entries in each bucket, with the worst at the root.
// Merging workers never needs to collect or sort the full set of matches.
#[derive(Default)]
struct Top {
    heaps: [BinaryHeap<Reverse<Candidate>>; 3],
}

impl Top {
    fn push(&mut self, bucket: usize, limit: usize, item: Candidate) {
        let heap = &mut self.heaps[bucket];
        if heap.len() < limit {
            heap.push(Reverse(item));
        } else if item > heap.peek().unwrap().0 {
            *heap.peek_mut().unwrap() = Reverse(item);
        }
    }
}

const ALL_FILES: usize = 10;
const ALL_FOLDERS: usize = 10;
const ALL_APPS: usize = 20;

/// A search keeps its original ID while newer queries can cancel it.
pub struct SearchToken<'a> {
    id: u32,
    latest: &'a AtomicU32,
}

impl<'a> SearchToken<'a> {
    pub fn new(id: u32, latest: &'a AtomicU32) -> Self {
        Self { id, latest }
    }

    fn cancelled(&self) -> bool {
        self.latest.load(Ordering::Relaxed) != self.id
    }
}

// Check each query word independently so folder and filename terms can be far
// apart. Like title abbreviations, allow two skipped characters per letter.
// Longer jumps must land at a boundary, e.g. "wr" in "WeatherReport".
fn file_score(
    pattern: &Pattern,
    text: Utf32Str<'_>,
    matcher: &mut Matcher,
    indices: &mut Vec<u32>,
) -> Option<u32> {
    let mut score = 0;
    for atom in &pattern.atoms {
        indices.clear();
        score += u32::from(atom.indices(text, matcher, indices)?);
        for pair in indices.windows(2) {
            if pair[1] - pair[0] <= 3 {
                continue;
            }
            let before = text.get(pair[1] - 1);
            let current = text.get(pair[1]);
            if before.is_alphanumeric()
                && current.is_alphanumeric()
                && !(before.is_lowercase() && current.is_uppercase())
            {
                return None;
            }
        }
    }
    Some(score)
}

pub fn search<'a>(
    entries: &[Arc<IndexedItem>],
    roots: &[String],
    ranking: &Ranking,
    filters: &SearchFilters,
    query: impl Into<super::filters::Query<'a>>,
    scope: SearchScope,
    token: SearchToken<'_>,
) -> SearchResponse {
    let query_id = token.id;
    if token.cancelled() {
        return SearchResponse {
            query_id,
            items: vec![],
        };
    }
    let parsed = query.into();
    let signals = ranking.for_query(parsed.original, now_ms());
    let query = parsed.text.as_ref();
    let term = query.to_lowercase();
    let mask = if term.is_ascii() { letters(&term) } else { 0 };
    let path_query = term
        .rsplit_once(['/', '\\'])
        .map(|(_, leaf)| (leaf, term.replace('\\', "/")));
    let words: Vec<_> = term.split_whitespace().collect();
    let pattern = Pattern::new(
        query,
        CaseMatching::Ignore,
        Normalization::Smart,
        AtomKind::Fuzzy,
    );
    let limits = if scope == SearchScope::All {
        [ALL_APPS, ALL_FOLDERS, ALL_FILES]
    } else {
        [RESULT_LIMIT; 3]
    };
    let chunk_size = if entries.len() < 50_000 { 1024 } else { 4096 };
    let top = entries
        .par_chunks(chunk_size)
        .enumerate()
        .map_init(
            || {
                (
                    Matcher::new(Config::DEFAULT),
                    Vec::new(),
                    String::new(),
                    Vec::new(),
                )
            },
            |(matcher, buf, parent, indices), (chunk_index, chunk)| {
                let mut top = Top::default();
                for (offset, item) in chunk.iter().enumerate() {
                    if token.cancelled() {
                        break;
                    }
                    let kind = item.record.kind;
                    let app = kind == ItemKind::App;
                    if !app && (item.path_letters | item.name_letters) & mask != mask {
                        continue;
                    }
                    let included = match scope {
                        SearchScope::All => true,
                        SearchScope::Apps => app,
                        SearchScope::Files => !app,
                        SearchScope::Images => item.category == FileCategory::Image,
                        SearchScope::Audio => item.category == FileCategory::Audio,
                        SearchScope::Videos => item.category == FileCategory::Video,
                    };
                    if !included || !filters.matches(item) {
                        continue;
                    }
                    let name = &item.title.lower;
                    let (tier, folder, text) = if query.is_empty() {
                        (MatchTier::Path, 0, 0)
                    } else if name == &term
                        || path_query.as_ref().is_some_and(|(leaf, path)| {
                            name == leaf
                                && item
                                    .record
                                    .path
                                    .chars()
                                    .flat_map(char::to_lowercase)
                                    .map(|c| if c == '\\' { '/' } else { c })
                                    .eq(path.chars())
                        })
                    {
                        (MatchTier::Exact, 0, 0)
                    } else if !app && name.starts_with(&term) {
                        (
                            MatchTier::Prefix,
                            0,
                            pattern
                                .score(Utf32Str::new(&item.record.name, buf), matcher)
                                .unwrap_or(0),
                        )
                    } else if let Some(hint) = item.folder_match(&words, parent) {
                        hint
                    } else {
                        let title = if app {
                            item.title.classify(&term)
                        } else {
                            None
                        };
                        let mut score_text = |value: &str| {
                            let text = Utf32Str::new(value, buf);
                            if app || path_query.is_some() {
                                pattern.score(text, matcher)
                            } else {
                                file_score(&pattern, text, matcher, indices)
                            }
                        };
                        let score = if item.name_letters & mask == mask {
                            score_text(&item.record.name)
                        } else {
                            None
                        };
                        if let Some(tier) = title {
                            (tier, 0, score.unwrap_or(0))
                        } else if let Some(score) = score {
                            (
                                if name.contains(&term) {
                                    MatchTier::Substring
                                } else {
                                    MatchTier::Fuzzy
                                },
                                0,
                                score,
                            )
                        } else if let Some(score) = score_text(&item.record.path) {
                            (MatchTier::Path, 0, score)
                        } else {
                            continue;
                        }
                    };
                    if !in_scope(&item.record, roots) || !parsed.matches(item) {
                        continue;
                    }
                    let (score, recent) = signals.score(&item.record.path, text, query.is_empty());
                    let bucket = if scope != SearchScope::All {
                        2
                    } else if app {
                        0
                    } else if kind == ItemKind::Folder {
                        1
                    } else {
                        2
                    };
                    top.push(
                        bucket,
                        limits[bucket],
                        Candidate {
                            strong_app: app && tier >= MatchTier::Typo,
                            tier,
                            parent: folder,
                            stem: tier == MatchTier::Prefix
                                && item.file_stem() == Some(term.as_str()),
                            score,
                            recent,
                            app,
                            index: Reverse(chunk_index * chunk_size + offset),
                        },
                    );
                }
                top
            },
        )
        .reduce(Top::default, |mut left, right| {
            for (bucket, heap) in right.heaps.into_iter().enumerate() {
                for Reverse(candidate) in heap {
                    left.push(bucket, limits[bucket], candidate);
                }
            }
            left
        });
    let mut ranked: Vec<_> = top.heaps.into_iter().flatten().collect();
    ranked.sort_unstable();
    let items = ranked
        .into_iter()
        .map(|Reverse(candidate)| {
            let entry = &entries[candidate.index.0];
            SearchItem {
                name: entry.record.name.clone(),
                path: entry.record.path.clone(),
                category: entry.category,
                match_tier: candidate.tier,
            }
        })
        .collect();
    SearchResponse { query_id, items }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::title::one_edit_apart;

    #[test]
    fn file_search_rejects_scattered_letters_but_keeps_meaningful_abbreviations() {
        let entries = prepare(
            [
                ("one/agent-web-attachment-composer", ItemKind::Folder),
                ("two/agent-web-attachment-composer", ItemKind::Folder),
                (
                    "two/agent-web-attachment-composer/readme.md",
                    ItemKind::File,
                ),
                ("two/agent-web-attachment-composer.txt", ItemKind::File),
                ("weaver/archive/other.md", ItemKind::File),
                ("local-weather", ItemKind::Folder),
                ("WeatherReport.md", ItemKind::File),
                ("Weather Station/observations.csv", ItemKind::File),
                ("Café Menu.pdf", ItemKind::File),
            ]
            .into_iter()
            .map(|(path, kind)| ItemRecord {
                name: path.rsplit('/').next().unwrap().into(),
                path: format!("/Projects/{path}"),
                kind,
            })
            .collect(),
        );
        let results = |query: &str, scope| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                query,
                scope,
                SearchToken::new(1, &AtomicU32::new(1)),
            )
            .items
            .into_iter()
            .map(|item| item.name)
            .collect::<Vec<_>>()
        };
        for scope in [SearchScope::All, SearchScope::Files] {
            assert_eq!(
                results("weather", scope),
                ["WeatherReport.md", "local-weather", "observations.csv"]
            );
            for (query, name) in [
                ("wthr", "local-weather"),
                ("wr", "WeatherReport.md"),
                ("awac", "agent-web-attachment-composer"),
                ("webcomp", "agent-web-attachment-composer.txt"),
                ("wthr obs", "observations.csv"),
                ("cafe", "Café Menu.pdf"),
            ] {
                assert!(
                    results(query, scope).iter().any(|hit| hit == name),
                    "{query}"
                );
            }
        }
    }

    #[test]
    fn app_name_matches_include_single_edits_for_longer_queries() {
        let entries = prepare(vec![
            ItemRecord {
                name: "ChatGPT".into(),
                path: "/Applications/ChatGPT.app".into(),
                kind: ItemKind::App,
            },
            ItemRecord {
                name: "ChatGPT".into(),
                path: "/Projects/ChatGPT".into(),
                kind: ItemKind::Folder,
            },
        ]);
        let results = |query: &str| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                query,
                SearchScope::All,
                SearchToken::new(1, &AtomicU32::new(1)),
            )
            .items
        };
        for (query, tier) in [
            ("chat", MatchTier::Prefix),
            (" CHATGPT ", MatchTier::Exact),
            ("gpt", MatchTier::Substring),
            ("chagGPT", MatchTier::Typo),
            ("chaatgpt", MatchTier::Typo),
            ("chagpt", MatchTier::Typo),
            ("chatgptx", MatchTier::Typo),
            ("chagtpt", MatchTier::Typo),
            ("cgt", MatchTier::Fuzzy),
        ] {
            let items = results(query);
            assert_eq!(items[0].match_tier, tier, "{query}");
            assert_eq!(items[0].category, FileCategory::App, "{query}");
        }
        assert_eq!(results("chagGPT").len(), 1);
        assert!(results("chzzgpt").is_empty());
        assert!(one_edit_apart("café", "cafe"));
        assert!(one_edit_apart("首页", "页首"));
    }

    #[test]
    fn app_prefix_beats_full_folder_names_before_both_cutoffs() {
        let mut records: Vec<_> = (0..1100)
            .map(|i| ItemRecord {
                name: "cal".into(),
                path: format!("/Projects/{i}/cal"),
                kind: ItemKind::Folder,
            })
            .collect();
        records.push(ItemRecord {
            name: "Calendar".into(),
            path: "/Applications/Calendar.app".into(),
            kind: ItemKind::App,
        });
        let entries = prepare(records);
        let results = |scope| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                "CAL",
                scope,
                SearchToken::new(1, &AtomicU32::new(1)),
            )
            .items
        };
        let all = results(SearchScope::All);
        assert_eq!(all.len(), ALL_FOLDERS + 1);
        assert_eq!(all[0].name, "Calendar");
        assert_eq!(all[0].match_tier, MatchTier::Prefix);
        assert_eq!(all[1].match_tier, MatchTier::Exact);
        assert_eq!(results(SearchScope::Files)[0].name, "cal");
    }

    #[test]
    fn app_title_words_survive_duplicate_folders_before_both_cutoffs() {
        let mut records: Vec<_> = (0..1100)
            .map(|i| ItemRecord {
                name: "studio".into(),
                path: format!("/Projects/{i}/studio"),
                kind: ItemKind::Folder,
            })
            .collect();
        for name in ["Audio Studio", "StudioX", "Multistudio", "Audio-Studio Pro"] {
            records.push(ItemRecord {
                name: name.into(),
                path: format!("/Applications/{name}.app"),
                kind: ItemKind::App,
            });
        }
        let entries = prepare(records);
        let results = |scope| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                "STUDIO",
                scope,
                SearchToken::new(1, &AtomicU32::new(1)),
            )
            .items
        };
        let all = results(SearchScope::All);
        assert_eq!(all.len(), ALL_FOLDERS + 4);
        assert!(all[..2].iter().all(|item| item.name.starts_with("Audio")));
        assert_eq!(all[2].name, "StudioX");
        assert_eq!(all.last().unwrap().name, "Multistudio");
        assert_eq!(results(SearchScope::Files).len(), RESULT_LIMIT);
    }

    #[test]
    fn app_prefix_survives_popular_file_matches_before_cutoff() {
        use crate::core::ranking::Usage;

        let mut ranking = Ranking::default();
        let mut records = vec![ItemRecord {
            name: "ChatGPT".into(),
            path: "/Applications/ChatGPT.app".into(),
            kind: ItemKind::App,
        }];
        let usage = ranking.history.entry(vec![]).or_default();
        for i in 0..1100 {
            let path = format!("/Projects/{i}/chat.md");
            usage.insert(
                path.clone(),
                Usage {
                    weight: 100.0,
                    last_open: now_ms(),
                },
            );
            records.push(ItemRecord {
                name: "chat.md".into(),
                path,
                kind: ItemKind::File,
            });
        }
        let result = search(
            &prepare(records),
            &["/Projects".into()],
            &ranking,
            &SearchFilters::default(),
            "chat",
            SearchScope::All,
            SearchToken::new(1, &AtomicU32::new(1)),
        );
        assert_eq!(result.items.len(), ALL_FILES + 1);
        assert_eq!(result.items[0].name, "ChatGPT");
    }

    #[test]
    fn exact_filenames_and_stems_survive_popular_prefixes() {
        use crate::core::ranking::Usage;

        let mut ranking = Ranking::default();
        let usage = ranking.history.entry(vec![]).or_default();
        let mut records: Vec<_> = (0..1100)
            .map(|i| {
                let name = format!("assessment.md-{i}.md");
                let path = format!("D:/Documents/annual-self/{name}");
                usage.insert(
                    path.clone(),
                    Usage {
                        weight: 100.0,
                        last_open: now_ms(),
                    },
                );
                ItemRecord {
                    name,
                    path,
                    kind: ItemKind::File,
                }
            })
            .collect();
        records.push(ItemRecord {
            name: "assessment.md".into(),
            path: "D:/Documents/annual-self/assessment.md".into(),
            kind: ItemKind::File,
        });
        let entries = prepare(records);
        for (query, tier) in [
            ("ASSESSMENT.md", MatchTier::Exact),
            ("assessment", MatchTier::Prefix),
            ("annual-self assessment", MatchTier::QualifiedExact),
            (r"d:\Documents\annual-self\assessment.md", MatchTier::Exact),
        ] {
            let result = search(
                &entries,
                &["D:/Documents".into()],
                &ranking,
                &SearchFilters::default(),
                query,
                SearchScope::All,
                SearchToken::new(1, &AtomicU32::new(1)),
            );
            assert!(!result.items.is_empty(), "{query}");
            assert_eq!(result.items[0].name, "assessment.md", "{query}");
            assert_eq!(result.items[0].match_tier, tier, "{query}");
        }
    }

    #[test]
    fn repeated_names_are_ranked_before_chunk_and_global_limits() {
        use crate::core::ranking::Usage;

        let mut records: Vec<_> = (0..1100)
            .map(|i| ItemRecord {
                name: "config.json".into(),
                path: format!("/Projects/{i}/config.json"),
                kind: ItemKind::File,
            })
            .collect();
        let usual = "/Projects/zzz/config.json";
        let shortcut = "/Projects/Beam-old/config.json";
        let target = "/Projects/Beam/config.json";
        let near = "/Projects/zzz/config.json.bak";
        for path in [usual, shortcut, target, near] {
            records.push(ItemRecord {
                name: path.rsplit('/').next().unwrap().into(),
                path: path.into(),
                kind: ItemKind::File,
            });
        }
        let entries = prepare(records);
        let mut ranking = Ranking::default();
        let usage = |weight| Usage {
            weight,
            last_open: now_ms(),
        };
        let general = ranking.history.entry(vec![]).or_default();
        general.insert(usual.into(), usage(20.0));
        general.insert(shortcut.into(), usage(3.0));
        general.insert(near.into(), usage(100.0));
        let key = ranking.query_key("conf").unwrap();
        ranking
            .history
            .entry(key.to_vec())
            .or_default()
            .insert(shortcut.into(), usage(3.0));
        let results = |query: &str| {
            search(
                &entries,
                &["/Projects".into()],
                &ranking,
                &SearchFilters::default(),
                query,
                SearchScope::All,
                SearchToken::new(1, &AtomicU32::new(1)),
            )
            .items
        };
        let items = results("config.json");
        assert_eq!(items.len(), ALL_FILES);
        assert_eq!(items[0].path, usual);
        assert_eq!(results(" CONF ")[0].path, shortcut);
        assert_eq!(results("beam config")[0].path, target);
        assert_eq!(results("config BEAM")[0].path, target);
        assert_eq!(results("Beam config.json")[0].path, target);
    }

    #[test]
    fn parent_phrases_beat_scattered_matches_before_truncation_in_either_order() {
        let mut records = Vec::new();
        for i in 0..10_000 {
            let parent = match i {
                9999 => "Holiday Memories",
                9998 => "Holiday Memories/Archive",
                9997 => "Old Holiday Memories",
                _ => "Holiday/Archive/Memories",
            };
            records.push(ItemRecord {
                name: "Images".into(),
                path: format!("/Projects/{i}/{parent}/Images"),
                kind: ItemKind::Folder,
            });
        }
        let entries = prepare(records);
        let results = |query: &str, scope| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                query,
                scope,
                SearchToken::new(1, &AtomicU32::new(1)),
            )
            .items
        };
        let first = results("images", SearchScope::All);
        assert_eq!(first.len(), ALL_FOLDERS);
        assert!(first.iter().all(|x| !x.path.contains("/9999/")));
        assert_eq!(results("images", SearchScope::Files).len(), RESULT_LIMIT);
        for q in [
            "images holiday memories",
            "holiday memories images",
            "type:folder holiday memories images",
        ] {
            let items = results(q, SearchScope::All);
            assert!(items[0].path.contains("/9999/"), "{q}");
            assert!(items[1].path.contains("/9998/"));
            assert!(items[2].path.contains("/9997/"));
        }
        assert!(results("images unavailable", SearchScope::All).is_empty());
    }

    #[test]
    fn category_limits_are_independent_and_cancelled_searches_return_nothing() {
        let entries = prepare(
            [ItemKind::App, ItemKind::Folder, ItemKind::File]
                .into_iter()
                .flat_map(|kind| {
                    (0..100).map(move |i| ItemRecord {
                        name: "Sample.txt".into(),
                        path: format!("/Projects/{}/{i}/Sample.txt", kind.as_str()),
                        kind,
                    })
                })
                .collect(),
        );
        let results = |id| {
            search(
                &entries,
                &["/Projects".into()],
                &Ranking::default(),
                &SearchFilters::default(),
                "sample",
                SearchScope::All,
                SearchToken::new(id, &AtomicU32::new(2)),
            )
            .items
        };
        assert!(results(1).is_empty());
        let items = results(2);
        let count = |kind| items.iter().filter(|item| item.category == kind).count();
        assert_eq!(count(FileCategory::App), ALL_APPS);
        assert_eq!(count(FileCategory::Folder), ALL_FOLDERS);
        assert_eq!(count(FileCategory::Text), ALL_FILES);
    }

    #[test]
    fn unified_search_includes_files_only_inside_indexed_roots() {
        let entries = prepare(vec![
            ItemRecord {
                name: "Calculator".into(),
                path: "/Applications/Calculator.app".into(),
                kind: ItemKind::App,
            },
            ItemRecord {
                name: "Budget.txt".into(),
                path: "/Projects/Calculator/Budget.txt".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Calculator.txt".into(),
                path: "/ProjectsArchive/Calculator.txt".into(),
                kind: ItemKind::File,
            },
        ]);
        let roots = ["/Projects".to_owned()];
        let ranking = Ranking::default();
        let filters = SearchFilters::default();
        let latest = AtomicU32::new(1);
        let response = search(
            &entries,
            &roots,
            &ranking,
            &filters,
            "calculator",
            SearchScope::All,
            SearchToken::new(1, &latest),
        );

        let names: Vec<_> = response
            .items
            .iter()
            .map(|item| item.name.as_str())
            .collect();
        assert_eq!(names, ["Calculator", "Budget.txt"]);
        assert_eq!(
            search(
                &entries,
                &roots,
                &ranking,
                &filters,
                "budget",
                SearchScope::Files,
                SearchToken::new(1, &latest)
            )
            .items
            .len(),
            1
        );
        assert!(search(
            &entries,
            &[],
            &ranking,
            &filters,
            "budget",
            SearchScope::Files,
            SearchToken::new(1, &latest)
        )
        .items
        .is_empty());
    }

    #[test]
    fn search_filters_respect_presets_custom_extensions_and_all_files() {
        let entries = prepare(vec![
            ItemRecord {
                name: "Finder".into(),
                path: "/System/Applications/Finder.app".into(),
                kind: ItemKind::App,
            },
            ItemRecord {
                name: "Designs".into(),
                path: "/Work/Designs".into(),
                kind: ItemKind::Folder,
            },
            ItemRecord {
                name: "Hero.png".into(),
                path: "/Work/Hero.png".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Backup.zip".into(),
                path: "/Work/Backup.zip".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Mockup.sketch".into(),
                path: "/Work/Mockup.sketch".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "VoiceMemo.m4a".into(),
                path: "/Work/VoiceMemo.m4a".into(),
                kind: ItemKind::File,
            },
            ItemRecord {
                name: "Demo.mp4".into(),
                path: "/Work/Demo.mp4".into(),
                kind: ItemKind::File,
            },
        ]);
        let roots = ["/Work".to_owned()];
        let ranking = Ranking::default();
        let latest = AtomicU32::new(1);

        // Default filters include Apps, Folders, Images; exclude Archives & custom .sketch
        let defaults = SearchFilters::default();
        let names: Vec<_> = search(
            &entries,
            &roots,
            &ranking,
            &defaults,
            "",
            SearchScope::All,
            SearchToken::new(1, &latest),
        )
        .items
        .into_iter()
        .map(|item| item.name)
        .collect();
        assert_eq!(names, ["Finder", "Designs", "Hero.png"]);

        // Adding a custom extension with leading dot and uppercase matches .sketch
        let custom = SearchFilters {
            applications: false,
            custom_extensions: vec![".SKETCH".into(), "sketch".into()],
            ..SearchFilters::default()
        }
        .normalized();
        assert_eq!(custom.custom_extensions, vec!["sketch"]);
        assert_eq!(
            custom.available_scopes(),
            [SearchScope::All, SearchScope::Files, SearchScope::Images]
        );
        let names: Vec<_> = search(
            &entries,
            &roots,
            &ranking,
            &custom,
            "",
            SearchScope::All,
            SearchToken::new(1, &latest),
        )
        .items
        .into_iter()
        .map(|item| item.name)
        .collect();
        assert_eq!(names, ["Designs", "Hero.png", "Mockup.sketch"]);

        // Enabling search_all_files includes .zip and .sketch even when presets are off
        let all_files = SearchFilters {
            applications: false,
            folders: false,
            documents: false,
            text: false,
            images: false,
            search_all_files: true,
            ..SearchFilters::default()
        };
        assert_eq!(
            all_files.available_scopes(),
            [
                SearchScope::All,
                SearchScope::Files,
                SearchScope::Images,
                SearchScope::Audio,
                SearchScope::Videos,
            ]
        );
        let names: Vec<_> = search(
            &entries,
            &roots,
            &ranking,
            &all_files,
            "",
            SearchScope::All,
            SearchToken::new(1, &latest),
        )
        .items
        .into_iter()
        .map(|item| item.name)
        .collect();
        assert_eq!(
            names,
            [
                "Backup.zip",
                "Demo.mp4",
                "Hero.png",
                "Mockup.sketch",
                "VoiceMemo.m4a"
            ]
        );

        // Media scope tabs filter specifically to Images, Audio (voice), and Videos
        let media_enabled = SearchFilters {
            images: true,
            videos: true,
            custom_extensions: vec!["m4a".into()],
            ..SearchFilters::default()
        };
        assert_eq!(
            media_enabled.available_scopes(),
            [
                SearchScope::All,
                SearchScope::Apps,
                SearchScope::Files,
                SearchScope::Images,
                SearchScope::Audio,
                SearchScope::Videos,
            ]
        );
        let audio_names: Vec<_> = search(
            &entries,
            &roots,
            &ranking,
            &media_enabled,
            "",
            SearchScope::Audio,
            SearchToken::new(1, &latest),
        )
        .items
        .into_iter()
        .map(|item| item.name)
        .collect();
        assert_eq!(audio_names, ["VoiceMemo.m4a"]);

        let video_names: Vec<_> = search(
            &entries,
            &roots,
            &ranking,
            &media_enabled,
            "",
            SearchScope::Videos,
            SearchToken::new(1, &latest),
        )
        .items
        .into_iter()
        .map(|item| item.name)
        .collect();
        assert_eq!(video_names, ["Demo.mp4"]);

        let image_names: Vec<_> = search(
            &entries,
            &roots,
            &ranking,
            &media_enabled,
            "",
            SearchScope::Images,
            SearchToken::new(1, &latest),
        )
        .items
        .into_iter()
        .map(|item| item.name)
        .collect();
        assert_eq!(image_names, ["Hero.png"]);
    }
}
