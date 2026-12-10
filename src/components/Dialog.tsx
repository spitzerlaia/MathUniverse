import { useEffect, useRef, useState } from 'react';

export type DialogState =
  | {
      type: 'prompt';
      title: string;
      value: string;
      placeholder?: string;
      confirmLabel?: string;
      onSubmit: (value: string) => void;
    }
  | {
      type: 'confirm';
      title: string;
      message?: string;
      confirmLabel?: string;
      danger?: boolean;
      onConfirm: () => void;
    }
  | null;

interface Props {
  state: DialogState;
  onClose: () => void;
}

/**
 * Modal propio para crear/renombrar/borrar. En el WebView de Android
 * window.prompt y window.confirm no son fiables, así que usamos siempre
 * este diálogo.
 */
export function Dialog({ state, onClose }: Props) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state?.type !== 'prompt') return;
    setValue(state.value);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, onClose]);

  if (!state) return null;

  const submit = () => {
    if (state.type === 'prompt') {
      const trimmed = value.trim();
      if (!trimmed) return;
      state.onSubmit(trimmed);
    } else {
      state.onConfirm();
    }
    onClose();
  };

  return (
    <div className="dialog-backdrop" onPointerDown={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <h2>{state.title}</h2>
        {state.type === 'confirm' && state.message && <p>{state.message}</p>}
        {state.type === 'prompt' && (
          <input
            ref={inputRef}
            className="dialog-input"
            value={value}
            placeholder={state.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          />
        )}
        <div className="dialog-actions">
          <button onClick={onClose}>Cancel</button>
          <button
            className={state.type === 'confirm' && state.danger ? 'danger solid' : 'primary'}
            onClick={submit}
            disabled={state.type === 'prompt' && !value.trim()}
          >
            {state.confirmLabel ?? (state.type === 'prompt' ? 'Save' : 'Delete')}
          </button>
        </div>
      </div>
    </div>
  );
}
