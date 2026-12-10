use crate::db::{self, Notebook, Page};

#[tauri::command]
pub fn list_notebooks() -> Result<Vec<Notebook>, String> {
    db::list_notebooks()
}

#[tauri::command]
pub fn create_notebook(title: String) -> Result<Notebook, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Title cannot be empty".into());
    }
    db::create_notebook(title)
}

#[tauri::command]
pub fn rename_notebook(id: String, title: String) -> Result<(), String> {
    if title.trim().is_empty() {
        return Err("Title cannot be empty".into());
    }
    db::rename_notebook(&id, title.trim())
}

#[tauri::command]
pub fn delete_notebook(id: String) -> Result<(), String> {
    db::delete_notebook(&id)
}

#[tauri::command]
pub fn list_pages(notebook_id: String) -> Result<Vec<Page>, String> {
    db::list_pages(&notebook_id)
}

#[tauri::command]
pub fn create_page(notebook_id: String, title: String) -> Result<Page, String> {
    let title = if title.trim().is_empty() { "Page" } else { title.trim() };
    db::create_page(&notebook_id, title)
}

#[tauri::command]
pub fn rename_page(id: String, title: String) -> Result<(), String> {
    if title.trim().is_empty() {
        return Err("Title cannot be empty".into());
    }
    db::rename_page(&id, title.trim())
}

#[tauri::command]
pub fn save_page_elements(id: String, elements: String) -> Result<(), String> {
    db::save_page_elements(&id, &elements)
}

#[tauri::command]
pub fn delete_page(id: String) -> Result<(), String> {
    db::delete_page(&id)
}
