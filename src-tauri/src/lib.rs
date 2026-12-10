mod commands;
mod db;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            commands::list_notebooks,
            commands::create_notebook,
            commands::rename_notebook,
            commands::delete_notebook,
            commands::list_pages,
            commands::create_page,
            commands::rename_page,
            commands::save_page_elements,
            commands::delete_page,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar Math Universe");
}
