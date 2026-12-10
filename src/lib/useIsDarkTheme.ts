import { useEffect, useState } from 'react';

/**
 * Reactively tracks whether the document root currently has Tailwind's `.dark` class.
 * Used by Canvas / SVG visualizers to switch palettes cleanly between
 * Feldman Amber Dark HUD and Paper White Light Gray + Light Blue mode.
 */
export function useIsDarkTheme(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === 'undefined') return true;
    return document.documentElement.classList.contains('dark');
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains('dark'));
    sync();

    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}
