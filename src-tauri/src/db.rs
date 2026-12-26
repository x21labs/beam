mod plugins;
mod ranking;

use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension, Result, Transaction};

use crate::{
    core::search::{ItemKind, ItemRecord, SearchFilters},
    i18n::Language,
    preferences::Appearance,
    terminal::TerminalId,
};

const DEFAULT_OPACITY: u8 = 95;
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

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PluginFileRecord {
    pub id: String,
    pub plugin_id: String,
    pub name: String,
    pub rel_path: String,
    pub size_bytes: i64,
    pub created_at: i64,
}

pub struct Database(pub(crate) Connection);

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)?;
        connection.execute_batch(&format!(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS note_grants (plugin TEXT PRIMARY KEY, root TEXT NOT NULL, fingerprint INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS plugin_kv (
                plugin_id TEXT NOT NULL,
                key TEXT NOT NULL,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (plugin_id, key)
             );
             CREATE TABLE IF NOT EXISTS plugin_reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                plugin_id TEXT NOT NULL, key TEXT NOT NULL, item TEXT NOT NULL,
                command TEXT NOT NULL, title TEXT NOT NULL, subtitle TEXT NOT NULL,
                local_time TEXT NOT NULL, snooze_until INTEGER, dismissed INTEGER NOT NULL DEFAULT 0,
                UNIQUE(plugin_id,key,item),
                FOREIGN KEY(plugin_id,key) REFERENCES plugin_kv(plugin_id,key) ON DELETE CASCADE
             );
             CREATE INDEX IF NOT EXISTS pending_reminders ON plugin_reminders(local_time) WHERE dismissed=0;
             CREATE TABLE IF NOT EXISTS plugin_files (
                id TEXT PRIMARY KEY NOT NULL,
                plugin_id TEXT NOT NULL,
                name TEXT NOT NULL,
                rel_path TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                created_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_plugin_files_plugin ON plugin_files(plugin_id);
             CREATE TABLE IF NOT EXISTS plugin_preferences (
                module TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(module,key)
             );
             CREATE TABLE IF NOT EXISTS command_subaliases (
                plugin TEXT NOT NULL, command TEXT NOT NULL, aliases TEXT NOT NULL,
                PRIMARY KEY(plugin, command)
             );
             CREATE TABLE IF NOT EXISTS command_preferences (
                id TEXT PRIMARY KEY, alias TEXT NOT NULL, enabled INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS plugin_item_sets (plugin TEXT PRIMARY KEY);
             CREATE TABLE IF NOT EXISTS plugin_items (
                 plugin TEXT NOT NULL REFERENCES plugin_item_sets(plugin) ON DELETE CASCADE,
                 id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(plugin,id)
             );
             CREATE TABLE IF NOT EXISTS widget_placements (
                 plugin TEXT NOT NULL, widget TEXT NOT NULL, small INTEGER NOT NULL,
                 x INTEGER, y INTEGER, hidden INTEGER NOT NULL DEFAULT 0,
                 pinned INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(plugin, widget)
             );
             CREATE TABLE IF NOT EXISTS widget_groups (
                 id INTEGER PRIMARY KEY, vertical INTEGER NOT NULL, far_edge INTEGER NOT NULL,
                 x INTEGER NOT NULL, y INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS widget_group_members (
                 plugin TEXT NOT NULL, widget TEXT NOT NULL, ordinal INTEGER NOT NULL,
                 group_id INTEGER NOT NULL REFERENCES widget_groups(id) ON DELETE CASCADE,
                 FOREIGN KEY(plugin,widget) REFERENCES widget_placements(plugin,widget) ON DELETE CASCADE,
                 PRIMARY KEY(plugin,widget), UNIQUE(group_id,ordinal)
             );
             CREATE TRIGGER IF NOT EXISTS dissolve_widget_group AFTER DELETE ON widget_group_members
             BEGIN
                 DELETE FROM widget_groups WHERE id=OLD.group_id AND
                     (SELECT count(*) FROM widget_group_members WHERE group_id=OLD.group_id) < 2;
             END;
             CREATE TABLE IF NOT EXISTS plugin_search_access (plugin TEXT PRIMARY KEY, digest TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS disabled_plugins (id TEXT PRIMARY KEY NOT NULL);
             CREATE TABLE IF NOT EXISTS plugin_installs (id TEXT PRIMARY KEY, source TEXT NOT NULL, version TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS plugin_operations (id TEXT PRIMARY KEY, had_user INTEGER NOT NULL, committed INTEGER NOT NULL DEFAULT 0);
             CREATE TABLE IF NOT EXISTS plugin_registry (id INTEGER PRIMARY KEY CHECK(id=1), url TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY NOT NULL);
             CREATE TABLE IF NOT EXISTS application_folders (path TEXT PRIMARY KEY NOT NULL);
             CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY NOT NULL);
             CREATE TABLE IF NOT EXISTS entries (
                path TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('app', 'file', 'folder'))
             );
             CREATE TABLE IF NOT EXISTS reset_request (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                erase INTEGER NOT NULL CHECK (erase IN (0, 1))
             );
             CREATE TABLE IF NOT EXISTS preferences (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                language TEXT NOT NULL DEFAULT 'system',
                appearance TEXT NOT NULL CHECK (appearance IN ('dark', 'light', 'system')),
                shortcut TEXT,
                include_applications INTEGER NOT NULL DEFAULT 1,
                include_folders INTEGER NOT NULL DEFAULT 1,
                include_documents INTEGER NOT NULL DEFAULT 1,
                include_text INTEGER NOT NULL DEFAULT 1,
                include_images INTEGER NOT NULL DEFAULT 1,
                include_audio INTEGER NOT NULL DEFAULT 0,
                include_videos INTEGER NOT NULL DEFAULT 0,
                include_archives INTEGER NOT NULL DEFAULT 0,
                search_all_files INTEGER NOT NULL DEFAULT 0,
                custom_extensions TEXT NOT NULL DEFAULT '',
                defaults_seeded INTEGER NOT NULL DEFAULT 0,
                tutorial_completed INTEGER NOT NULL DEFAULT 0,
                shortcut_search_web TEXT,
                shortcut_actions TEXT,
                shortcut_reveal TEXT,
                shortcut_copy_path TEXT,
                shortcut_open_in_terminal TEXT,
                preferred_terminal TEXT NOT NULL DEFAULT 'automatic',
                opacity INTEGER NOT NULL DEFAULT {DEFAULT_OPACITY}
             );
             INSERT OR IGNORE INTO preferences (id, appearance, shortcut) VALUES (1, 'system', NULL);",
        ))?;
        if !connection.column_exists(None, "preferences", "language")? {
            connection.execute_batch(
                "ALTER TABLE preferences ADD COLUMN language TEXT NOT NULL DEFAULT 'system'",
            )?;
        }
        // The former window command and inline chat now share one Favorite.
        connection.execute_batch(
            "UPDATE OR IGNORE favorites SET id='beam.ai-chat/chat' WHERE id='beam.ai-chat/panel';
             DELETE FROM favorites WHERE id='beam.ai-chat/panel';",
        )?;
        ranking::initialize(&connection)?;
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
                 include_archives = ?8,
                 search_all_files = ?9,
                 custom_extensions = ?10
             WHERE id = 1",
            params![
                i64::from(filters.applications),
                i64::from(filters.folders),
                i64::from(filters.documents),
                i64::from(filters.text),
                i64::from(filters.images),
                i64::from(filters.audio),
                i64::from(filters.videos),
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
        self.0
            .query_row("SELECT opacity FROM preferences WHERE id = 1", [], |row| {
                Ok(clamp_opacity(row.get::<_, i64>(0)?))
            })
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

    pub fn application_folders(&self) -> Result<Vec<String>> {
        let mut statement = self
            .0
            .prepare("SELECT path FROM application_folders ORDER BY path")?;
        let rows = statement.query_map([], |row| row.get(0))?;
        rows.collect()
    }

    pub fn replace_application_folders(&mut self, paths: &[String]) -> Result<()> {
        let tx = self.0.transaction()?;
        tx.execute("DELETE FROM application_folders", [])?;
        for path in paths {
            tx.execute("INSERT INTO application_folders VALUES (?1)", [path])?;
        }
        tx.commit()
    }

    pub fn replace_roots(&mut self, paths: &[String]) -> Result<()> {
        self.save_roots(paths, false)
    }

    pub fn save_roots(&mut self, paths: &[String], reset_apps: bool) -> Result<()> {
        let transaction = self.0.transaction()?;
        transaction.execute("DELETE FROM roots", [])?;
        if reset_apps {
            transaction.execute("DELETE FROM application_folders", [])?;
        }
        {
            let mut insert = transaction.prepare("INSERT OR IGNORE INTO roots VALUES (?1)")?;
            for path in paths {
                insert.execute([path])?;
            }
        }
        // A saved empty list is also a configured scope.
        transaction.execute(
            "UPDATE preferences SET defaults_seeded = 1 WHERE id = 1",
            [],
        )?;
        transaction.commit()
    }

    pub fn language(&self) -> Result<Language> {
        self.0
            .query_row("SELECT language FROM preferences WHERE id = 1", [], |row| {
                Ok(Language::parse(&row.get::<_, String>(0)?))
            })
    }

    pub fn save_language(&self, language: Language) -> Result<()> {
        self.0.execute(
            "UPDATE preferences SET language = ?1 WHERE id = 1",
            [language.as_str()],
        )?;
        Ok(())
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

    pub fn items(&self) -> Result<Vec<ItemRecord>> {
        let mut statement = self.0.prepare("SELECT path, name, kind FROM entries")?;
        let items = statement.query_map([], read_item)?.collect();
        items
    }

    // Keep the complete pin order even for commands, live results and missing files.
    pub fn favorite_items(&self) -> Result<(Vec<String>, Vec<ItemRecord>)> {
        let mut statement = self.0.prepare(
            "SELECT f.id, e.name, e.kind FROM favorites f
             LEFT JOIN entries e ON e.path = f.id ORDER BY f.rowid DESC",
        )?;
        let mut rows = statement.query([])?;
        let mut ids = Vec::new();
        let mut records = Vec::new();
        while let Some(row) = rows.next()? {
            if !matches!(row.get_ref(2)?, rusqlite::types::ValueRef::Null) {
                records.push(read_item(row)?);
            }
            ids.push(row.get(0)?);
        }
        Ok((ids, records))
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
    fn beam_ai_window_favorite_moves_to_chat_without_duplicates() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("beam.sqlite");
        for _ in 0..2 {
            let db = Database::open(&path).unwrap();
            db.0.execute("INSERT INTO favorites VALUES ('beam.ai-chat/panel')", [])
                .unwrap();
            drop(db);
            let db = Database::open(&path).unwrap();
            assert_eq!(db.favorite_items().unwrap().0, ["beam.ai-chat/chat"]);
        }
    }

    #[test]
    fn favorites_preserve_order_and_join_only_current_index_records() {
        let db = Database::open(Path::new(":memory:")).unwrap();
        db.0.execute_batch(
            "INSERT INTO entries VALUES ('/a','Updated','file'), ('/b','Other','folder');
             INSERT INTO favorites (id) VALUES ('/a'), ('beam.core/settings'), ('/gone');",
        )
        .unwrap();
        let (ids, records) = db.favorite_items().unwrap();
        assert_eq!(ids, ["/gone", "beam.core/settings", "/a"]);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].name, "Updated");
        assert_eq!(records[0].path, "/a");
    }

    #[test]
    fn preserves_existing_preferences_when_adding_language() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("beam.sqlite");
        Connection::open(&path)
            .unwrap()
            .execute_batch(
                "CREATE TABLE preferences (id INTEGER PRIMARY KEY, appearance TEXT, shortcut TEXT);
             INSERT INTO preferences VALUES (1, 'light', 'alt+Space');",
            )
            .unwrap();
        let db = Database::open(&path).unwrap();
        assert_eq!(db.language().unwrap(), Language::System);
        db.save_language(Language::Chinese).unwrap();
        drop(db);
        let reopened = Database::open(&path).unwrap();
        assert_eq!(reopened.language().unwrap(), Language::Chinese);
        assert_eq!(
            reopened.preferences().unwrap(),
            (Appearance::Light, Some("alt+Space".into()))
        );
    }

    #[test]
    fn persists_search_filters_and_shortcuts() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("beam.sqlite");
        let mut db = Database::open(&db_path).unwrap();
        assert!(!db.defaults_seeded().unwrap());
        assert!(!db.tutorial_completed().unwrap());
        assert_eq!(db.opacity().unwrap(), DEFAULT_OPACITY);
        assert_eq!(db.preferred_terminal().unwrap(), TerminalId::Automatic);
        assert_eq!(
            db.launcher_shortcuts().unwrap(),
            StoredLauncherShortcuts::default()
        );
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
        db.replace_roots(&[]).unwrap();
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
        assert_eq!(
            reopened.preferred_terminal().unwrap(),
            TerminalId::Alacritty
        );
        assert_eq!(reopened.launcher_shortcuts().unwrap(), custom_shortcuts);
        reopened.save_opacity(10).unwrap();
        assert_eq!(reopened.opacity().unwrap(), MIN_OPACITY);
        assert_eq!(reopened.search_filters().unwrap(), updated);

        reopened
            .save_preferences(Appearance::Light, Some("alt+Space"))
            .unwrap();
        reopened.reset_shortcuts().unwrap();
        assert_eq!(reopened.preferences().unwrap(), (Appearance::Light, None));
        assert_eq!(
            reopened.launcher_shortcuts().unwrap(),
            StoredLauncherShortcuts::default()
        );
    }
}
