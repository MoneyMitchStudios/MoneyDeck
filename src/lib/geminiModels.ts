import type { ApiConnectionConfig } from '../types/moneydeck';

export interface GeminiModelCatalogEntry {
  id: string;
  name: string;
  role: string;
  modality: 'text' | 'multimodal' | 'image' | 'video' | 'music' | 'world';
  freeTier: string;
  proTier: string;
  ultraTier: string;
  supportsDeepThink?: boolean;
}

/**
 * Active Google Gemini model lineup mapped to valid @google/genai SDK model IDs.
 * Deep Think Mode is controlled via ThinkingLevel (HIGH / XHIGH) on Gemini 4 models.
 */
export const GEMINI_MODEL_CATALOG: GeminiModelCatalogEntry[] = [
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    role: 'Flagship frontier reasoning & complex workflows',
    modality: 'text',
    freeTier: 'No',
    proTier: 'Search AI Mode only',
    ultraTier: 'Yes (Full app, AI Mode, AI Studio & Antigravity)',
    supportsDeepThink: true,
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    role: 'Advanced coding, analysis & multi-step reasoning',
    modality: 'text',
    freeTier: 'Limited / Rate-limited',
    proTier: 'Yes (Full app, AI Studio & Antigravity)',
    ultraTier: 'Yes (5x–20x higher limits)',
    supportsDeepThink: true,
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    role: 'High-speed default everyday assistant',
    modality: 'text',
    freeTier: 'Yes (Standard limits)',
    proTier: 'Yes (Expanded limits)',
    ultraTier: 'Yes (Highest limits)',
    supportsDeepThink: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    role: 'Lightweight fallback when compute caps are reached',
    modality: 'text',
    freeTier: 'Yes (Automatic fallback)',
    proTier: 'Yes (Automatic fallback)',
    ultraTier: 'Yes',
  },
  {
    id: 'gemini-omni-1.2-flash',
    name: 'Gemini Omni Flash (Veo 3 / 3.1)',
    role: 'Multimodal workflows & text/photo-to-video generation',
    modality: 'video',
    freeTier: 'Very limited',
    proTier: 'Yes (Gemini app, Google Flow · up to 3/day)',
    ultraTier: 'Yes (Higher limits · up to 5/day)',
  },
  {
    id: 'gemini-nano-banana-3',
    name: 'Nano Banana 3',
    role: 'Image generation & editing (1K–4K)',
    modality: 'image',
    freeTier: 'Up to 20/day',
    proTier: 'Up to 100/day',
    ultraTier: 'Up to 1,000/day',
  },
  {
    id: 'lyria-3-pro-preview',
    name: 'Lyria 3 Pro',
    role: 'High-fidelity full-length text-to-music generation',
    modality: 'music',
    freeTier: 'Limited',
    proTier: 'Yes',
    ultraTier: 'Yes (Highest limits)',
  },
  {
    id: 'lyria-3-clip-preview',
    name: 'Lyria 3 Clip',
    role: 'High-fidelity 30s text-to-music clip generation',
    modality: 'music',
    freeTier: 'Limited',
    proTier: 'Yes',
    ultraTier: 'Yes (Highest limits)',
  },
  {
    id: 'genie-4',
    name: 'Project Genie (Genie 3 / 4)',
    role: 'Interactive 3D world generation',
    modality: 'world',
    freeTier: 'No',
    proTier: 'No',
    ultraTier: 'Yes',
  },
];

export const ACTIVE_GEMINI_MODEL_IDS: string[] = GEMINI_MODEL_CATALOG.map((m) => m.id);

export const GEMINI_MODEL_META_BY_ID: Record<string, GeminiModelCatalogEntry> = Object.fromEntries(
  GEMINI_MODEL_CATALOG.map((entry) => [entry.id, entry])
);

export const DEEP_THINK_TIER_ROW = {
  name: 'Deep Think Mode',
  role: 'Parallel reasoning for intensive math, science & logic (Thinking Depth: Deep / XHIGH)',
  freeTier: 'No',
  proTier: 'Yes (Standard daily cap)',
  ultraTier: 'Yes (Highest daily cap)',
};

export function formatGeminiModelLabel(modelId: string): string {
  const meta = GEMINI_MODEL_META_BY_ID[modelId];
  return meta ? `${meta.name} (${meta.id})` : modelId;
}

/**
 * Returns true when a connection is enabled, has at least one visible model,
 * and (for Gemini) has its API key configured in host setup.
 */
export function isConnectionVisibleInPickers(conn: ApiConnectionConfig): boolean {
  if (!conn.enabled) return false;
  if (conn.provider === 'gemini' && conn.envVarName.trim() && !conn.secretConfigured) {
    return false;
  }
  return Array.isArray(conn.models) && conn.models.length > 0;
}
