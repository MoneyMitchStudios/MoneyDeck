import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: string;
  variant: ToastVariant;
  message: string;
}

interface ToastContextValue {
  pushToast: {
    (variant: ToastVariant, message: string): void;
    (message: string, variant?: ToastVariant): void;
  };
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_VARIANTS = new Set<string>(['success', 'error', 'info', 'warning']);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (first: string, second?: string) => {
      let variant: ToastVariant = 'info';
      let message = first;
      if (TOAST_VARIANTS.has(first)) {
        variant = first as ToastVariant;
        message = second ?? '';
      } else if (second && TOAST_VARIANTS.has(second)) {
        variant = second as ToastVariant;
        message = first;
      }
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, variant, message }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 4200);
    },
    [dismiss]
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      pushToast: pushToast as ToastContextValue['pushToast'],
      success: (m) => pushToast('success', m),
      error: (m) => pushToast('error', m),
      info: (m) => pushToast('info', m),
      warning: (m) => pushToast('warning', m),
    }),
    [pushToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none font-mono"
      >
        {toasts.map((t) => {
          const styles =
            t.variant === 'success'
              ? 'border-[#16A34A] dark:border-[#3FB950] bg-white dark:bg-[#0D1310] text-[#14532D] dark:text-[#D1FAE5]'
              : t.variant === 'error'
                ? 'border-[#DC2626] dark:border-[#F85149] bg-white dark:bg-[#190D0E] text-[#7F1D1D] dark:text-[#FEE2E2]'
                : t.variant === 'warning'
                  ? 'border-[#D97706] dark:border-[#D29922] bg-white dark:bg-[#191408] text-[#92400E] dark:text-[#FDE68A]'
                  : 'border-[#0284C7] dark:border-[#FF8A00] bg-white dark:bg-[#14100A] text-[#0C4A6E] dark:text-[#FDE68A]';
          return (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-2.5 px-3 py-2.5 text-xs border shadow-lg tui-pane ${styles}`}
            >
              {t.variant === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16A34A] dark:text-[#3FB950]" aria-hidden="true" />
              ) : t.variant === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626] dark:text-[#F85149]" aria-hidden="true" />
              ) : t.variant === 'warning' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706] dark:text-[#D29922]" aria-hidden="true" />
              ) : (
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
              )}
              <span className="flex-1 leading-snug break-words">{t.message}</span>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="opacity-70 hover:opacity-100 shrink-0 p-0.5"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      pushToast: () => {},
      success: () => {},
      error: () => {},
      info: () => {},
      warning: () => {},
    };
  }
  return ctx;
}
