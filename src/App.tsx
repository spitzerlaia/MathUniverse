import { useCallback, useEffect, useState } from 'react';
import { api, runningInTauri } from './api';
import type { Notebook, Page } from './types';
import { Whiteboard } from './components/Whiteboard';
import { Dialog, type DialogState } from './components/Dialog';

export default function App() {
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [notebookId, setNotebookId] = useState<string | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [pageId, setPageId] = useState<string | null>(null);
  const [viewKey, setViewKey] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('mu_sidebar_collapsed') === '1'; }
    catch { return false; }
  });
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches,
  );

  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)');
    const onChange = () => setIsMobile(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('mu_sidebar_collapsed', sidebarCollapsed ? '1' : '0'); }
    catch { /* ignored */ }
  }, [sidebarCollapsed]);

  const refreshNotebooks = useCallback(async () => {
    try {
      const list = await api.listNotebooks();
      setNotebooks(list);
      setNotebookId((current) => current ?? list[0]?.id ?? null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const refreshPages = useCallback(async (id: string) => {
    try {
      const list = await api.listPages(id);
      setPages(list);
      setPageId((current) => current ?? list[0]?.id ?? null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => { void refreshNotebooks(); }, [refreshNotebooks]);
  useEffect(() => { if (notebookId) void refreshPages(notebookId); }, [notebookId, refreshPages]);

  const currentNotebook = notebooks.find((n) => n.id === notebookId);
  const currentPage = pages.find((p) => p.id === pageId);

  function createNotebook() {
    setDialog({
      type: 'prompt',
      title: 'New notebook',
      value: 'My notebook',
      confirmLabel: 'Create',
      onSubmit: (title) => {
        void (async () => {
          setBusy(true);
          try {
            const book = await api.createNotebook(title);
            await refreshNotebooks();
            setNotebookId(book.id);
            setPageId(null);
            setPages([]);
            setDrawerOpen(false);
          } catch (e) { setError(String(e)); }
          finally { setBusy(false); }
        })();
      },
    });
  }

  function renameNotebook() {
    if (!currentNotebook) return;
    setDialog({
      type: 'prompt',
      title: 'Rename notebook',
      value: currentNotebook.title,
      confirmLabel: 'Save',
      onSubmit: (title) => {
        void (async () => {
          await api.renameNotebook(currentNotebook.id, title);
          await refreshNotebooks();
        })();
      },
    });
  }

  function deleteNotebook() {
    if (!currentNotebook) return;
    setDialog({
      type: 'confirm',
      title: 'Delete notebook',
      message: `Delete "${currentNotebook.title}" and all its pages? This cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        void (async () => {
          await api.deleteNotebook(currentNotebook.id);
          setNotebookId(null);
          setPageId(null);
          setPages([]);
          setDrawerOpen(false);
          await refreshNotebooks();
        })();
      },
    });
  }

  function createPage() {
    if (!notebookId) return;
    setDialog({
      type: 'prompt',
      title: 'New page',
      value: `Page ${pages.length + 1}`,
      confirmLabel: 'Create',
      onSubmit: (title) => {
        void (async () => {
          setBusy(true);
          try {
            const page = await api.createPage(notebookId, title);
            await refreshPages(notebookId);
            setPageId(page.id);
            setViewKey((k) => k + 1);
            setDrawerOpen(false);
          } catch (e) { setError(String(e)); }
          finally { setBusy(false); }
        })();
      },
    });
  }

  function renamePage() {
    if (!currentPage) return;
    setDialog({
      type: 'prompt',
      title: 'Rename page',
      value: currentPage.title,
      confirmLabel: 'Save',
      onSubmit: (title) => {
        void (async () => {
          await api.renamePage(currentPage.id, title);
          if (notebookId) await refreshPages(notebookId);
        })();
      },
    });
  }

  function deletePage() {
    if (!currentPage) return;
    setDialog({
      type: 'confirm',
      title: 'Delete page',
      message: `Delete page "${currentPage.title}"?`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        void (async () => {
          await api.deletePage(currentPage.id);
          setPageId(null);
          if (notebookId) await refreshPages(notebookId);
        })();
      },
    });
  }

  return (
    <div className="app-shell">
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}

      <aside className={[
        'sidebar',
        drawerOpen ? 'open' : '',
        !isMobile && sidebarCollapsed ? 'collapsed' : '',
      ].filter(Boolean).join(' ')}>
        <button
          className="sidebar-toggle"
          onClick={() => setSidebarCollapsed((v) => !v)}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!sidebarCollapsed}
        >{sidebarCollapsed ? '»' : '«'}</button>
        <div className="brand">
          <span className="brand-mark">ƒ</span>
          <div><strong>Math Universe</strong><small>Math notebook</small></div>
          <button className="drawer-close" onClick={() => setDrawerOpen(false)} aria-label="Close menu">×</button>
        </div>

        <div className="side-section">
          <div className="side-heading">
            <span>Notebooks</span>
            <button onClick={createNotebook} disabled={busy} title="New notebook">+</button>
          </div>
          <div className="side-list">
            {notebooks.map((book) => (
              <button
                key={book.id}
                className={book.id === notebookId ? 'selected' : ''}
                title={book.title}
                onClick={() => {
                  setNotebookId(book.id);
                  setPageId(null);
                  setDrawerOpen(false);
                  void refreshPages(book.id);
                }}
              >
                <span>📘</span>
                <span className="grow truncate">{book.title}</span>
                <small>{book.page_count}</small>
              </button>
            ))}
            {notebooks.length === 0 && <p className="side-empty">No notebooks yet.</p>}
          </div>
        </div>

        {currentNotebook && (
          <>
            <div className="side-section">
              <div className="side-heading">
                <span>Pages</span>
                <button onClick={createPage} disabled={busy} title="New page">+</button>
              </div>
              <div className="side-list">
                {pages.map((page) => (
                  <button
                    key={page.id}
                    className={page.id === pageId ? 'selected' : ''}
                    title={page.title}
                    onClick={() => {
                      setPageId(page.id);
                      setViewKey((k) => k + 1);
                      setDrawerOpen(false);
                    }}
                  >
                    <span>▤</span>
                    <span className="grow truncate">{page.title}</span>
                  </button>
                ))}
                {pages.length === 0 && <p className="side-empty">No pages.</p>}
              </div>
            </div>
            <div className="side-actions">
              <button onClick={renameNotebook}>Rename notebook</button>
              <button className="danger" onClick={deleteNotebook}>Delete notebook</button>
            </div>
          </>
        )}

        <div className="side-footer">{runningInTauri ? 'Desktop · Local SQLite' : 'Development preview'}</div>
      </aside>

      <main className="workspace">
        <header className="mobile-topbar">
          <button className="icon-btn" onClick={() => setDrawerOpen(true)} aria-label="Notebooks and pages">☰</button>
          <div className="mobile-title">
            <strong className="truncate">{currentPage?.title ?? currentNotebook?.title ?? 'Math Universe'}</strong>
            <small className="truncate">
              {currentPage ? currentNotebook?.title : currentNotebook ? 'Notebook' : 'Math notebook'}
            </small>
          </div>
          <button className="icon-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="More actions">⋯</button>
          {menuOpen && (
            <>
              <div className="menu-backdrop" onClick={() => setMenuOpen(false)} />
              <div className="top-menu">
                {currentNotebook && <button onClick={() => { setMenuOpen(false); createPage(); }}>New page</button>}
                {currentPage && <button onClick={() => { setMenuOpen(false); renamePage(); }}>Rename page</button>}
                {currentNotebook && <button onClick={() => { setMenuOpen(false); renameNotebook(); }}>Rename notebook</button>}
                {currentPage && <button className="danger" onClick={() => { setMenuOpen(false); deletePage(); }}>Delete page</button>}
                <button onClick={() => { setMenuOpen(false); createNotebook(); }}>New notebook</button>
              </div>
            </>
          )}
        </header>

        {error && <div className="error-banner">{error}</div>}

        {!currentNotebook ? (
          <div className="welcome">
            <h1>Math Universe</h1>
            <p>Your math notebook, stored on this device.</p>
            <button className="primary" onClick={createNotebook}>Create your first notebook</button>
          </div>
        ) : !currentPage ? (
          <div className="welcome">
            <h1>{currentNotebook.title}</h1>
            <p>Create a page to start drawing and writing formulas.</p>
            <button className="primary" onClick={createPage}>New page</button>
          </div>
        ) : (
          <>
            <header className="page-header">
              <div>
                <small>{currentNotebook.title}</small>
                <h1>{currentPage.title}</h1>
              </div>
              <div className="page-actions">
                <button onClick={renamePage}>Rename</button>
                <button className="danger" onClick={deletePage}>Delete page</button>
              </div>
            </header>
            <Whiteboard key={`${currentPage.id}-${viewKey}`} page={currentPage} />
          </>
        )}
      </main>

      <Dialog state={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}
