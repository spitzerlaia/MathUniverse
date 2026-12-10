import type { Notebook, Page } from './types';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri) {
    const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
    return tauriInvoke<T>(command, args);
  }
  return fallback<T>(command, args);
}

function read<T>(key: string, empty: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : empty;
  } catch {
    return empty;
  }
}

function write<T>(key: string, value: T): void {
  localStorage.setItem(key, JSON.stringify(value));
}

function touch(id: string): void {
  const books = read<Notebook[]>('mu_notebooks', []);
  write('mu_notebooks', books.map((b) => (b.id === id ? { ...b, updated_at: new Date().toISOString() } : b)));
}

async function fallback<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const a: Record<string, unknown> = { ...(args ?? {}) };
  // Tauri expone los argumentos Rust en camelCase; el adaptador local acepta ambos.
  if (a.notebookId === undefined && a.notebook_id !== undefined) a.notebookId = a.notebook_id;
  if (a.notebook_id === undefined && a.notebookId !== undefined) a.notebook_id = a.notebookId;
  const books = () => read<Notebook[]>('mu_notebooks', []);
  const pages = (id: string) => read<Page[]>(`mu_pages_${id}`, []);

  switch (command) {
    case 'list_notebooks':
      return books().sort((x, y) => y.updated_at.localeCompare(x.updated_at)) as T;
    case 'create_notebook': {
      const stamp = new Date().toISOString();
      const book: Notebook = {
        id: crypto.randomUUID(), title: String(a.title), created_at: stamp, updated_at: stamp, page_count: 0,
      };
      write('mu_notebooks', [book, ...books()]);
      return book as T;
    }
    case 'rename_notebook': {
      write('mu_notebooks', books().map((b) => b.id === a.id ? { ...b, title: String(a.title) } : b));
      return undefined as T;
    }
    case 'delete_notebook': {
      write('mu_notebooks', books().filter((b) => b.id !== a.id));
      localStorage.removeItem(`mu_pages_${a.id}`);
      return undefined as T;
    }
    case 'list_pages':
      return pages(String(a.notebook_id)).sort((x, y) => x.position - y.position) as T;
    case 'create_page': {
      const list = pages(String(a.notebook_id));
      const stamp = new Date().toISOString();
      const page: Page = {
        id: crypto.randomUUID(),
        notebook_id: String(a.notebook_id),
        title: String(a.title),
        position: list.length,
        elements: '[]',
        created_at: stamp,
        updated_at: stamp,
      };
      write(`mu_pages_${page.notebook_id}`, [...list, page]);
      touch(page.notebook_id);
      return page as T;
    }
    case 'rename_page': {
      const all = books();
      for (const book of all) {
        const list = pages(book.id);
        if (list.some((p) => p.id === a.id)) {
          write(`mu_pages_${book.id}`, list.map((p) => p.id === a.id ? { ...p, title: String(a.title) } : p));
        }
      }
      return undefined as T;
    }
    case 'save_page_elements': {
      const all = books();
      for (const book of all) {
        const list = pages(book.id);
        if (list.some((p) => p.id === a.id)) {
          write(`mu_pages_${book.id}`, list.map((p) => p.id === a.id ? { ...p, elements: String(a.elements) } : p));
        }
      }
      return undefined as T;
    }
    case 'delete_page': {
      const all = books();
      for (const book of all) {
        const list = pages(book.id);
        if (list.some((p) => p.id === a.id)) {
          write(`mu_pages_${book.id}`, list.filter((p) => p.id !== a.id));
        }
      }
      return undefined as T;
    }
    default:
      throw new Error(`Comando desconocido: ${command}`);
  }
}

export const api = {
  listNotebooks: () => invoke<Notebook[]>('list_notebooks'),
  createNotebook: (title: string) => invoke<Notebook>('create_notebook', { title }),
  renameNotebook: (id: string, title: string) => invoke<void>('rename_notebook', { id, title }),
  deleteNotebook: (id: string) => invoke<void>('delete_notebook', { id }),
  listPages: (notebookId: string) => invoke<Page[]>('list_pages', { notebookId }),
  createPage: (notebookId: string, title: string) => invoke<Page>('create_page', { notebookId, title }),
  renamePage: (id: string, title: string) => invoke<void>('rename_page', { id, title }),
  savePageElements: (id: string, elements: string) => invoke<void>('save_page_elements', { id, elements }),
  deletePage: (id: string) => invoke<void>('delete_page', { id }),
};

export const runningInTauri = isTauri;
