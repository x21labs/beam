use std::{
    collections::HashMap,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{params, Connection, OptionalExtension, Result, Transaction};

use crate::{
    core::search::{ItemKind, ItemRecord, SearchFilters},
    preferences::Appearance,
    terminal::TerminalId,
};

const DEFAULT_OPACITY: u8 = 85;
pub const MIN_OPACITY: u8 = 35;
pub const MAX_OPACITY: u8 = 100;

pub fn clamp_opacity(value: i64) -> u8 {
    value.clamp(i64::from(MIN_OPACITY), i64::from(MAX_OPACITY)) as u8
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct StoredLauncherShortcuts {
    pub search_web: Option<String>,
    pub actions: Option<String>,
    pub reveal: Option<String>,
    pub copy_path: Option<String>,
    pub open_in_terminal: Option<String>,
}

pub struct Database(Connection);

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY NOT NULL);
             CREATE TABLE IF NOT EXISTS entries (
                path TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('app', 'file', 'folder'))
             );
             CREATE TABLE IF NOT EXISTS recents (
                path TEXT PRIMARY KEY NOT NULL,
                last_open INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS preferences (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                appearance TEXT NOT NULL CHECK (appearance IN ('dark', 'light', 'system')),
                shortcut TEXT
             );
             INSERT OR IGNORE INTO preferences (id, appearance, shortcut) VALUES (1, 'dark', NULL);",
        )?;
        migrate_preferences(&connection)?;
        Ok(Self(connection))
    }

    pub fn search_filters(&self) -> Result<SearchFilters> {
        self.0.query_row(
            "SELECT include_applications, include_folders, include_documents, include_text,
                    include_images, include_audio, include_videos, include_archives,
                    search_all_files, custom_extensions
             FROM preferences WHERE id = 1",
            [],
            |row| {
                let raw_extensions: String = row.get(9)?;
                let custom_extensions = if raw_extensions.is_empty() {
                    Vec::new()
                } else {
                    raw_extensions.split(',').map(str::to_owned).collect()
                };
                Ok(SearchFilters {
                    applications: row.get::<_, i64>(0)? != 0,
                    folders: row.get::<_, i64>(1)? != 0,
                    documents: row.get::<_, i64>(2)? != 0,
                    text: row.get::<_, i64>(3)? != 0,
                    images: row.get::<_, i64>(4)? != 0,
                    audio: row.get::<_, i64>(5)? != 0,
                    videos: row.get::<_, i64>(6)? != 0,
                    archives: row.get::<_, i64>(7)? != 0,
                    search_all_files: row.get::<_, i64>(8)? != 0,
                    custom_extensions,
                }
                .normalized())
            },
        )
    }

    pub fn save_search_filters(&self, filters: &SearchFilters) -> Result<()> {
        let extensions = filters.custom_extensions.join(",");
        self.0.execute(
            "UPDATE preferences
             SET include_applications = ?1,
                 include_folders = ?2,
                 include_documents = ?3,
                 include_text = ?4,
                 include_images = ?5,
                 include_audio = ?6,
                 include_videos = ?7,
                 include_media = ?8,
                 include_archives = ?9,
                 search_all_files = ?10,
                 custom_extensions = ?11
             WHERE id = 1",
            params![
                i64::from(filters.applications),
                i64::from(filters.folders),
                i64::from(filters.documents),
                i64::from(filters.text),
                i64::from(filters.images),
                i64::from(filters.audio),
                i64::from(filters.videos),
                i64::from(filters.audio || filters.videos),
                i64::from(filters.archives),
                i64::from(filters.search_all_files),
                extensions,
            ],
        )?;
        Ok(())
    }

    pub fn defaults_seeded(&self) -> Result<bool> {
        self.0.query_row(
            "SELECT defaults_seeded FROM preferences WHERE id = 1",
            [],
            |row| Ok(row.get::<_, i64>(0)? != 0),
        )
    }

    pub fn mark_defaults_seeded(&self) -> Result<()> {
        self.0
            .execute("UPDATE preferences SET defaults_seeded = 1 WHERE id = 1", [])?;
        Ok(())
    }

    pub fn tutorial_completed(&self) -> Result<bool> {
        self.0.query_row(
            "SELECT tutorial_completed FROM preferences WHERE id = 1",
            [],
            |row| Ok(row.get::<_, i64>(0)? != 0),
        )
    }

    pub fn set_tutorial_completed(&self, completed: bool) -> Result<()> {
        self.0.execute(
            "UPDATE preferences SET tutorial_completed = ?1 WHERE id = 1",
            params![i64::from(completed)],
        )?;
        Ok(())
    }

    pub fn opacity(&self) -> Result<u8> {
        self.0.query_row(
            "SELECT opacity FROM preferences WHERE id = 1",
            [],
            |row| Ok(clamp_opacity(row.get::<_, i64>(0)?)),
        )
    }

    pub fn save_opacity(&self, opacity: u8) -> Result<()> {
        let clamped = clamp_opacity(i64::from(opacity));
        self.0.execute(
            "UPDATE preferences SET opacity = ?1 WHERE id = 1",
            params![i64::from(clamped)],
        )?;
        Ok(())
    }

    pub fn preferred_terminal(&self) -> Result<TerminalId> {
        self.0.query_row(
            "SELECT preferred_terminal FROM preferences WHERE id = 1",
            [],
            |row| Ok(TerminalId::from_storage(&row.get::<_, String>(0)?)),
        )
    }

    pub fn save_preferred_terminal(&self, terminal: TerminalId) -> Result<()> {
        self.0.execute(
            "UPDATE preferences SET preferred_terminal = ?1 WHERE id = 1",
            [terminal.as_str()],
        )?;
        Ok(())
    }

    pub fn replace_roots(&mut self, paths: &[String]) -> Result<()> {
        let transaction = self.0.transaction()?;
        transaction.execute("DELETE FROM roots", [])?;
        {
            let mut insert = transaction.prepare("INSERT OR IGNORE INTO roots VALUES (?1)")?;
            for path in paths {
                insert.execute([path])?;
            }
        }
        transaction.commit()
    }

    pub fn preferences(&self) -> Result<(Appearance, Option<String>)> {
        self.0.query_row(
            "SELECT appearance, shortcut FROM preferences WHERE id = 1",
            [],
            |row| {
                Ok((
                    Appearance::from_storage(&row.get::<_, String>(0)?),
                    row.get(1)?,
                ))
            },
        )
    }

    pub fn save_preferences(&self, appearance: Appearance, shortcut: Option<&str>) -> Result<()> {
        self.0.execute(
            "UPDATE preferences SET appearance = ?1, shortcut = ?2 WHERE id = 1",
            params![appearance.as_str(), shortcut],
        )?;
        Ok(())
    }

    pub fn launcher_shortcuts(&self) -> Result<StoredLauncherShortcuts> {
        self.0.query_row(
            "SELECT shortcut_search_web, shortcut_actions, shortcut_reveal, shortcut_copy_path,
                    shortcut_open_in_terminal
             FROM preferences WHERE id = 1",
            [],
            |row| {
                Ok(StoredLauncherShortcuts {
                    search_web: row.get(0)?,
                    actions: row.get(1)?,
                    reveal: row.get(2)?,
                    copy_path: row.get(3)?,
                    open_in_terminal: row.get(4)?,
                })
            },
        )
    }

    pub fn save_launcher_shortcuts(&self, shortcuts: &StoredLauncherShortcuts) -> Result<()> {
        self.0.execute(
            "UPDATE preferences
             SET shortcut_search_web = ?1,
                 shortcut_actions = ?2,
                 shortcut_reveal = ?3,
                 shortcut_copy_path = ?4,
                 shortcut_open_in_terminal = ?5
             WHERE id = 1",
            params![
                shortcuts.search_web.as_deref(),
                shortcuts.actions.as_deref(),
                shortcuts.reveal.as_deref(),
                shortcuts.copy_path.as_deref(),
                shortcuts.open_in_terminal.as_deref(),
            ],
        )?;
        Ok(())
    }

    pub fn reset_shortcuts(&self) -> Result<()> {
        self.0.execute(
            "UPDATE preferences
             SET shortcut = NULL,
                 shortcut_search_web = NULL,
                 shortcut_actions = NULL,
                 shortcut_reveal = NULL,
                 shortcut_copy_path = NULL,
                 shortcut_open_in_terminal = NULL
             WHERE id = 1",
            [],
        )?;
        Ok(())
    }

    pub fn roots(&self) -> Result<Vec<String>> {
        let mut statement = self.0.prepare("SELECT path FROM roots ORDER BY path")?;
        let paths = statement.query_map([], |row| row.get(0))?.collect();
        paths
    }

    pub fn add_root(&self, path: &str) -> Result<()> {
        self.0
            .execute("INSERT OR IGNORE INTO roots VALUES (?1)", [path])?;
        Ok(())
    }

    pub fn remove_root(&self, path: &str) -> Result<()> {
        self.0
            .execute("DELETE FROM roots WHERE path = ?1", [path])?;
        Ok(())
    }

    pub fn items(&self) -> Result<Vec<ItemRecord>> {
        let mut statement = self.0.prepare("SELECT path, name, kind FROM entries")?;
        let items = statement.query_map([], read_item)?.collect();
        items
    }

    pub fn item(&self, path: &str) -> Result<Option<ItemRecord>> {
        self.0
            .query_row(
                "SELECT path, name, kind FROM entries WHERE path = ?1",
                [path],
                read_item,
            )
            .optional()
    }

    pub fn replace_items(&mut self, items: &[ItemRecord]) -> Result<()> {
        let transaction = self.0.transaction()?;
        transaction.execute("DELETE FROM entries", [])?;
        write_items(&transaction, items)?;
        transaction.commit()
    }

    pub fn apply_changes(&mut self, removed: &[&str], upserted: &[ItemRecord]) -> Result<()> {
        let transaction = self.0.transaction()?;
        {
            let mut delete = transaction.prepare("DELETE FROM entries WHERE path = ?1")?;
            for path in removed {
                delete.execute([path])?;
            }
        }
        write_items(&transaction, upserted)?;
        transaction.commit()
    }

    pub fn recents(&self) -> Result<HashMap<String, i64>> {
        let mut statement = self.0.prepare("SELECT path, last_open FROM recents")?;
        let recents = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect();
        recents
    }

    pub fn record_open(&mut self, path: &str) -> Result<HashMap<String, i64>> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let transaction = self.0.transaction()?;
        transaction.execute(
            "INSERT INTO recents VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET last_open = excluded.last_open",
            params![path, now],
        )?;
        transaction.execute(
            "DELETE FROM recents WHERE path IN (
                 SELECT path FROM recents ORDER BY last_open DESC, path LIMIT -1 OFFSET 100
             )",
            [],
        )?;
        transaction.commit()?;
        self.recents()
    }
}

fn write_items(transaction: &Transaction<'_>, items: &[ItemRecord]) -> Result<()> {
    let mut insert = transaction.prepare(
        "INSERT INTO entries VALUES (?1, ?2, ?3)
         ON CONFLICT(path) DO UPDATE SET name = excluded.name, kind = excluded.kind",
    )?;
    for item in items {
        insert.execute(params![item.path, item.name, item.kind.as_str()])?;
    }
    Ok(())
}

fn migrate_preferences(connection: &Connection) -> Result<()> {
    let mut statement = connection.prepare("PRAGMA table_info(preferences)")?;
    let existing: Vec<String> = statement
        .query_map([], |row| row.get(1))?
        .collect::<Result<Vec<_>>>()?;
    drop(statement);

    let had_tutorial = existing.iter().any(|column| column == "tutorial_completed");
    let had_media = existing.iter().any(|column| column == "include_media");
    let had_audio = existing.iter().any(|column| column == "include_audio");
    let had_videos = existing.iter().any(|column| column == "include_videos");
    let opacity_definition = format!("INTEGER NOT NULL DEFAULT {DEFAULT_OPACITY}");
    let columns = [
        ("include_applications", "INTEGER NOT NULL DEFAULT 1"),
        ("include_folders", "INTEGER NOT NULL DEFAULT 1"),
        ("include_documents", "INTEGER NOT NULL DEFAULT 1"),
        ("include_text", "INTEGER NOT NULL DEFAULT 1"),
        ("include_images", "INTEGER NOT NULL DEFAULT 1"),
        ("include_media", "INTEGER NOT NULL DEFAULT 0"),
        ("include_audio", "INTEGER NOT NULL DEFAULT 0"),
        ("include_videos", "INTEGER NOT NULL DEFAULT 0"),
        ("include_archives", "INTEGER NOT NULL DEFAULT 0"),
        ("search_all_files", "INTEGER NOT NULL DEFAULT 0"),
        ("custom_extensions", "TEXT NOT NULL DEFAULT ''"),
        ("defaults_seeded", "INTEGER NOT NULL DEFAULT 0"),
        ("tutorial_completed", "INTEGER NOT NULL DEFAULT 0"),
        ("opacity", opacity_definition.as_str()),
        ("shortcut_search_web", "TEXT"),
        ("shortcut_actions", "TEXT"),
        ("shortcut_reveal", "TEXT"),
        ("shortcut_copy_path", "TEXT"),
        ("shortcut_open_in_terminal", "TEXT"),
        ("preferred_terminal", "TEXT NOT NULL DEFAULT 'automatic'"),
    ];
    for (name, definition) in columns {
        if !existing.iter().any(|column| column == name) {
            connection.execute(
                &format!("ALTER TABLE preferences ADD COLUMN {name} {definition}"),
                [],
            )?;
        }
    }
    // Existing installs that already seeded defaults should skip the first-run tour.
    if !had_tutorial {
        connection.execute(
            "UPDATE preferences SET tutorial_completed = 1 WHERE defaults_seeded = 1",
            [],
        )?;
    }
    if had_media && (!had_audio || !had_videos) {
        connection.execute(
            "UPDATE preferences SET include_audio = include_media, include_videos = include_media WHERE id = 1",
            [],
        )?;
    }
    Ok(())
}

fn read_item(row: &rusqlite::Row<'_>) -> Result<ItemRecord> {
    let kind = match row.get::<_, String>(2)?.as_str() {
        "app" => ItemKind::App,
        "folder" => ItemKind::Folder,
        _ => ItemKind::File,
    };
    Ok(ItemRecord {
        path: row.get(0)?,
        name: row.get(1)?,
        kind,
    })
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn migrates_existing_preferences_and_persists_search_filters() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("beam.sqlite");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE preferences (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    appearance TEXT NOT NULL CHECK (appearance IN ('dark', 'light', 'system')),
                    shortcut TEXT
                );
                INSERT INTO preferences VALUES (1, 'light', NULL);",
            )
            .unwrap();
        }

        let db = Database::open(&db_path).unwrap();
        assert!(!db.defaults_seeded().unwrap());
        assert!(!db.tutorial_completed().unwrap());
        assert_eq!(db.opacity().unwrap(), DEFAULT_OPACITY);
        assert_eq!(db.preferred_terminal().unwrap(), TerminalId::Automatic);
        assert_eq!(db.launcher_shortcuts().unwrap(), StoredLauncherShortcuts::default());
        assert_eq!(db.search_filters().unwrap(), SearchFilters::default());

        let updated = SearchFilters {
            applications: true,
            folders: false,
            documents: true,
            text: false,
            images: true,
            audio: true,
            videos: false,
            archives: false,
            search_all_files: false,
            custom_extensions: vec![".Sketch".into(), "blend".into()],
        }
        .normalized();
        db.save_search_filters(&updated).unwrap();
        db.mark_defaults_seeded().unwrap();
        db.set_tutorial_completed(true).unwrap();
        db.save_opacity(72).unwrap();
        db.save_preferred_terminal(TerminalId::Alacritty).unwrap();
        let custom_shortcuts = StoredLauncherShortcuts {
            search_web: Some("alt+Enter".into()),
            actions: Some("control+KeyJ".into()),
            reveal: Some("control+shift+KeyR".into()),
            copy_path: Some("control+shift+KeyP".into()),
            open_in_terminal: Some("control+shift+KeyT".into()),
        };
        db.save_launcher_shortcuts(&custom_shortcuts).unwrap();

        let reopened = Database::open(&db_path).unwrap();
        assert!(reopened.defaults_seeded().unwrap());
        assert!(reopened.tutorial_completed().unwrap());
        assert_eq!(reopened.opacity().unwrap(), 72);
        assert_eq!(reopened.preferred_terminal().unwrap(), TerminalId::Alacritty);
        assert_eq!(reopened.launcher_shortcuts().unwrap(), custom_shortcuts);
        reopened.save_opacity(10).unwrap();
        assert_eq!(reopened.opacity().unwrap(), MIN_OPACITY);
        assert_eq!(reopened.search_filters().unwrap(), updated);

        reopened.save_preferences(Appearance::Light, Some("alt+Space")).unwrap();
        reopened.reset_shortcuts().unwrap();
        assert_eq!(reopened.preferences().unwrap(), (Appearance::Light, None));
        assert_eq!(reopened.launcher_shortcuts().unwrap(), StoredLauncherShortcuts::default());
    }

    #[test]
    fn upgrades_skip_tutorial_when_defaults_already_seeded() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("beam.sqlite");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE preferences (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    appearance TEXT NOT NULL CHECK (appearance IN ('dark', 'light', 'system')),
                    shortcut TEXT,
                    defaults_seeded INTEGER NOT NULL DEFAULT 0
                );
                INSERT INTO preferences (id, appearance, shortcut, defaults_seeded)
                VALUES (1, 'dark', NULL, 1);",
            )
            .unwrap();
        }

        let db = Database::open(&db_path).unwrap();
        assert!(db.defaults_seeded().unwrap());
        assert!(db.tutorial_completed().unwrap());
    }

    #[test]
    fn migrates_legacy_include_media_into_audio_and_videos() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("beam.sqlite");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE preferences (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    appearance TEXT NOT NULL CHECK (appearance IN ('dark', 'light', 'system')),
                    shortcut TEXT,
                    include_media INTEGER NOT NULL DEFAULT 0
                );
                INSERT INTO preferences (id, appearance, shortcut, include_media)
                VALUES (1, 'dark', NULL, 1);",
            )
            .unwrap();
        }

        let db = Database::open(&db_path).unwrap();
        let filters = db.search_filters().unwrap();
        assert!(filters.audio);
        assert!(filters.videos);
    }
}
