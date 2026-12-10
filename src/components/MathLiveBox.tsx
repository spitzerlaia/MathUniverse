'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface MathLiveHandle {
  insert: (latex: string) => void;
  focus: () => void;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  color?: string;
  fontSize?: number;
  toggles?: {
    kb: { x: number; y: number };
    menu: { x: number; y: number };
  };
}

type MathFieldElement = HTMLElement & {
  value: string;
  insert: (latex: string) => void;
  focus: () => void;
};

function keyboardApi(): { show: () => void; hide: () => void } | undefined {
  return (window as unknown as {
    mathVirtualKeyboard?: { show: () => void; hide: () => void };
  }).mathVirtualKeyboard;
}

// MathLive opens menu submenus through a delayed timer. If the math-field is
// unmounted before that timer fires, MathLive calls showPopover() on a
// detached element and the browser throws "Invalid on disconnected popover
// elements". A detached popover can never be displayed, so ignoring the call
// is safe and keeps the console clean.
let popoverGuardInstalled = false;
function installPopoverGuard() {
  if (popoverGuardInstalled || typeof HTMLElement === 'undefined') return;
  popoverGuardInstalled = true;
  const proto = HTMLElement.prototype;
  const original = proto.showPopover;
  if (typeof original !== 'function') return;
  proto.showPopover = function (this: HTMLElement, ...args: Parameters<typeof original>) {
    if (!this.isConnected) return;
    return original.apply(this, args);
  };
}
installPopoverGuard();

export const MathLiveBox = forwardRef<MathLiveHandle, Props>(function MathLiveBox(
  { value, onChange, onBlur, color = '#e8edf8', fontSize = 15, toggles },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<MathFieldElement | null>(null);
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  const [ready, setReady] = useState(false);

  onChangeRef.current = onChange;
  onBlurRef.current = onBlur;

  useEffect(() => {
    let alive = true;
    import('mathlive').then(() => {
      if (!alive || !hostRef.current) return;
      const field = document.createElement('math-field') as MathFieldElement;
      field.value = value;
      // "auto" abre el teclado virtual del dispositivo al enfocar y lo mantiene
      // visible mientras el campo siga montado (clave en móvil).
      field.setAttribute('math-virtual-keyboard-policy', 'auto');
      field.setAttribute('placeholder', 'Type a formula…');
      field.classList.add('paint-math-field');
      field.style.color = color;
      field.style.fontSize = `${fontSize}px`;
      field.addEventListener('input', () => onChangeRef.current(field.value));
      field.addEventListener('blur', () => onBlurRef.current?.());
      hostRef.current.appendChild(field);
      fieldRef.current = field;
      setReady(true);
      field.focus();
      keyboardApi()?.show();
    }).catch(() => setReady(false));

    return () => {
      alive = false;
      keyboardApi()?.hide();
      const field = fieldRef.current;
      if (field) {
        // Blur first so MathLive tears down any open menu before detachment.
        field.blur();
        field.remove();
      }
      fieldRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const field = fieldRef.current;
    if (field && field.value !== value) field.value = value;
  }, [value]);

  useEffect(() => {
    const field = fieldRef.current;
    if (field) field.style.color = color;
  }, [color, ready]);

  useEffect(() => {
    const field = fieldRef.current;
    if (field) field.style.fontSize = `${fontSize}px`;
  }, [fontSize, ready]);

  // Los botones de teclado y menú de MathLive se sacan de la caja morada:
  // se colocan a su lado mediante variables CSS consumidas por ::part().
  useEffect(() => {
    const field = fieldRef.current;
    if (!field || !toggles) return;
    field.style.setProperty('--mu-kb-left', `${toggles.kb.x}px`);
    field.style.setProperty('--mu-kb-top', `${toggles.kb.y}px`);
    field.style.setProperty('--mu-menu-left', `${toggles.menu.x}px`);
    field.style.setProperty('--mu-menu-top', `${toggles.menu.y}px`);
  }, [toggles, ready]);

  // MathLive abre su menú (☰) en pointerdown, pero lo cierra con el primer
  // clic o scroll posterior. En una pantalla táctil ese mismo toque acaba
  // sobre la capa transparente que MathLive coloca bajo el dedo (y el teclado
  // suele provocar un scroll al redimensionar), así que el menú se cerraba
  // al instante. Durante el gesto de apertura se ignora ese cierre.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;

    let toggle: Element | null = null;
    let retryTimer = 0;
    let attempts = 0;
    let disposed = false;
    let shieldUntil = 0;
    const isScrim = (target: EventTarget | null) => target instanceof Element && target.getAttribute('role') === 'presentation';

    // Con una pulsación de más de 120 ms MathLive deja el menú en estado
    // "open" (pensado para un ratón mantenido): sus opciones no responden y
    // el primer clic externo lo cierra. En táctil hay que pasarlo a "modal".
    const promoteToModal = () => {
      const menu = (field as unknown as {
        _mathfield?: { _menu?: { state?: string } };
      })._mathfield?._menu;
      if (menu?.state === 'open') menu.state = 'modal';
    };

    const onPointerDown = (event: Event) => {
      // Un toque sobre el scrim es un toque fuera del menú: debe cerrarlo.
      if (isScrim(event.target)) return;
      shieldUntil = performance.now() + 1500;
      // El menú se crea en este mismo evento; se promueve en cuanto termina.
      window.setTimeout(promoteToModal, 0);
    };
    const onGestureEvent = (event: Event) => {
      if (performance.now() >= shieldUntil) return;
      event.stopPropagation();
      if (event.type === 'click') event.preventDefault();
      if (event.type === 'pointerup') {
        // El click se emite justo después del pointerup: deja una ventana corta.
        shieldUntil = performance.now() + 200;
        promoteToModal();
      }
    };
    const onScrollLike = (event: Event) => {
      if (performance.now() < shieldUntil) event.stopImmediatePropagation();
    };

    // El contenido del shadow DOM puede tardar un instante en crearse.
    const attach = () => {
      if (disposed) return;
      toggle = field.shadowRoot?.querySelector('[part="menu-toggle"]') ?? null;
      if (!toggle) {
        if (attempts++ < 100) retryTimer = window.setTimeout(attach, 50);
        return;
      }
      toggle.addEventListener('pointerdown', onPointerDown, true);
      toggle.addEventListener('pointerup', onGestureEvent, true);
      toggle.addEventListener('click', onGestureEvent, true);
      document.addEventListener('scroll', onScrollLike, true);
      document.addEventListener('touchmove', onScrollLike, true);
    };
    attach();

    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      toggle?.removeEventListener('pointerdown', onPointerDown, true);
      toggle?.removeEventListener('pointerup', onGestureEvent, true);
      toggle?.removeEventListener('click', onGestureEvent, true);
      document.removeEventListener('scroll', onScrollLike, true);
      document.removeEventListener('touchmove', onScrollLike, true);
    };
  }, [ready]);

  useImperativeHandle(ref, () => ({
    insert(latex: string) { fieldRef.current?.insert(latex); fieldRef.current?.focus(); },
    focus() { fieldRef.current?.focus(); },
  }));

  return (
    <div ref={hostRef} className="paint-math-host">
      {!ready && <span className="paint-math-loading">Loading math editor…</span>}
    </div>
  );
});
