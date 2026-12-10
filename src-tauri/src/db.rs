use std::path::PathBuf;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Notebook {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub page_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Page {
    pub id: String,
    pub notebook_id: String,
    pub title: String,
    pub position: i64,
    pub elements: String,
    pub created_at: String,
    pub updated_at: String,
}

pub fn database_path() -> PathBuf {
    let dir = dirs_fallback();
    std::fs::create_dir_all(&dir).ok();
    dir.join("math-universe.sqlite")
}

fn dirs_fallback() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
        return PathBuf::from(appdata).join("Math Universe");
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        return PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("Math Universe");
    }
    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        return PathBuf::from(home).join(".math-universe");
    }
    #[cfg(target_os = "android")]
    {
        // En Android no hay HOME/APPDATA. El directorio interno de la app es
        // el único garantizado por el sistema y no necesita permisos extra.
        return PathBuf::from("/data/data/com.mathuniverse.notebook/files");
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux", target_os = "android")))]
    {
        PathBuf::from(".")
    }
}

pub fn open() -> Result<Connection, String> {
    let conn = Connection::open(database_path()).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE IF NOT EXISTS notebooks (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS pages (
             id TEXT PRIMARY KEY,
             notebook_id TEXT NOT NULL,
             title TEXT NOT NULL,
             position INTEGER NOT NULL DEFAULT 0,
             elements TEXT NOT NULL DEFAULT '[]',
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL,
             FOREIGN KEY (notebook_id) REFERENCES notebooks(id) ON DELETE CASCADE
         );
         CREATE INDEX IF NOT EXISTS pages_notebook_idx ON pages(notebook_id, position);",
    )
    .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn list_notebooks() -> Result<Vec<Notebook>, String> {
    let conn = open()?;
    let mut stmt = conn
        .prepare(
            "SELECT n.id, n.title, n.created_at, n.updated_at,
                    (SELECT COUNT(*) FROM pages p WHERE p.notebook_id = n.id)
             FROM notebooks n ORDER BY n.updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Notebook {
                id: row.get(0)?,
                title: row.get(1)?,
                created_at: row.get(2)?,
                updated_at: row.get(3)?,
                page_count: row.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn create_notebook(title: &str) -> Result<Notebook, String> {
    let conn = open()?;
    let id = uuid::Uuid::new_v4().to_string();
    let stamp = now();
    conn.execute(
        "INSERT INTO notebooks (id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
        params![id, title, stamp],
    )
    .map_err(|e| e.to_string())?;
    Ok(Notebook {
        id,
        title: title.to_string(),
        created_at: stamp.clone(),
        updated_at: stamp,
        page_count: 0,
    })
}

pub fn rename_notebook(id: &str, title: &str) -> Result<(), String> {
    let conn = open()?;
    conn.execute(
        "UPDATE notebooks SET title = ?1, updated_at = ?2 WHERE id = ?3",
        params![title, now(), id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_notebook(id: &str) -> Result<(), String> {
    let conn = open()?;
    conn.execute("DELETE FROM pages WHERE notebook_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM notebooks WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_pages(notebook_id: &str) -> Result<Vec<Page>, String> {
    let conn = open()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, notebook_id, title, position, elements, created_at, updated_at
             FROM pages WHERE notebook_id = ?1 ORDER BY position ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![notebook_id], |row| {
            Ok(Page {
                id: row.get(0)?,
                notebook_id: row.get(1)?,
                title: row.get(2)?,
                position: row.get(3)?,
                elements: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

pub fn create_page(notebook_id: &str, title: &str) -> Result<Page, String> {
    let conn = open()?;
    let position: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM pages WHERE notebook_id = ?1",
            params![notebook_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let stamp = now();
    conn.execute(
        "INSERT INTO pages (id, notebook_id, title, position, elements, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, '[]', ?5, ?5)",
        params![id, notebook_id, title, position, stamp],
    )
    .map_err(|e| e.to_string())?;
    Ok(Page {
        id,
        notebook_id: notebook_id.to_string(),
        title: title.to_string(),
        position,
        elements: "[]".to_string(),
        created_at: stamp.clone(),
        updated_at: stamp,
    })
}

pub fn rename_page(id: &str, title: &str) -> Result<(), String> {
    let conn = open()?;
    conn.execute(
        "UPDATE pages SET title = ?1, updated_at = ?2 WHERE id = ?3",
        params![title, now(), id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn save_page_elements(id: &str, elements: &str) -> Result<(), String> {
    let conn = open()?;
    conn.execute(
        "UPDATE pages SET elements = ?1, updated_at = ?2 WHERE id = ?3",
        params![elements, now(), id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_page(id: &str) -> Result<(), String> {
    let conn = open()?;
    conn.execute("DELETE FROM pages WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}
