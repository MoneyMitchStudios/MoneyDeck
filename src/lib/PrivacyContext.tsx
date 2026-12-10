import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  maskEndpoint,
  maskHost,
  maskIp,
  maskMac,
  maskPath,
  maskSensitiveText,
  maskSerial,
  maskSsid,
} from './privacyMask';

const STORAGE_KEY = 'moneydeck-private-mode';

export interface PrivacyContextValue {
  privateMode: boolean;
  setPrivateMode: React.Dispatch<React.SetStateAction<boolean>>;
  togglePrivateMode: () => void;
  mIp: (value: string | null | undefined) => string;
  mEndpoint: (addr: string | null | undefined, port: number | string | null | undefined) => string;
  mMac: (value: string | null | undefined) => string;
  mSsid: (value: string | null | undefined, indexHint?: number) => string;
  mHost: (value: string | null | undefined) => string;
  mPath: (value: string | null | undefined) => string;
  mSerial: (value: string | null | undefined) => string;
  mUrl: (value: string | null | undefined) => string;
  mText: (value: string | null | undefined) => string;
}

const PrivacyContext = createContext<PrivacyContextValue | null>(null);

export function PrivacyProvider({ children }: { children: React.ReactNode }) {
  const [privateMode, setPrivateMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, privateMode ? 'true' : 'false');
    } catch {
      // Ignore storage quota or sandbox errors
    }
  }, [privateMode]);

  const togglePrivateMode = useCallback(() => {
    setPrivateMode((prev) => !prev);
  }, []);

  const value = useMemo<PrivacyContextValue>(
    () => ({
      privateMode,
      setPrivateMode,
      togglePrivateMode,
      mIp: (v) => maskIp(v, privateMode),
      mEndpoint: (a, p) => maskEndpoint(a, p, privateMode),
      mMac: (v) => maskMac(v, privateMode),
      mSsid: (v, idx) => maskSsid(v, privateMode, idx),
      mHost: (v) => maskHost(v, privateMode),
      mPath: (v) => maskPath(v, privateMode),
      mSerial: (v) => maskSerial(v, privateMode),
      mUrl: (v) => {
        if (!v) return '';
        if (!privateMode) return v;
        try {
          const parsed = new URL(v);
          return `${parsed.protocol}//[PRIVATE-HOST]${parsed.pathname === '/' ? '' : parsed.pathname}`;
        } catch {
          return maskSensitiveText(v, true);
        }
      },
      mText: (v) => maskSensitiveText(v, privateMode),
    }),
    [privateMode, togglePrivateMode]
  );

  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>;
}

export function usePrivacy(): PrivacyContextValue {
  const ctx = useContext(PrivacyContext);
  if (!ctx) {
    return {
      privateMode: false,
      setPrivateMode: () => {},
      togglePrivateMode: () => {},
      mIp: (v) => v ?? '',
      mEndpoint: (a, p) => (p !== null && p !== undefined && String(p) !== '' ? `${a ?? ''}:${p}` : a ?? ''),
      mMac: (v) => v ?? '',
      mSsid: (v) => v ?? '',
      mHost: (v) => v ?? '',
      mPath: (v) => v ?? '',
      mSerial: (v) => v ?? '',
      mUrl: (v) => v ?? '',
      mText: (v) => v ?? '',
    };
  }
  return ctx;
}
