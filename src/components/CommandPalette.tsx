import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Folder,
  Lock,
  Moon,
  Search,
  Sparkles,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AgentConfig,
  ApiConnectionConfig,
  SavedScript,
  WorkspaceBookmark,
} from '../types/moneydeck';
import { usePrivacy } from '../lib/PrivacyContext';

export interface PaletteActionItem {
  id: string;
  group: 'Panels' | 'Macros' | 'Agents' | 'Models' | 'Bookmarks' | 'Quick Actions';
  label: string;
  subtitle: string;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  navItems: Array<{ id: string; label: string; breadcrumb: string }>;
  scripts: SavedScript[];
  agents: AgentConfig[];
  connections: ApiConnectionConfig[];
  bookmarks: WorkspaceBookmark[];
  darkMode: boolean;
  onNavigate: (navId: string) => void;
  onRunMacro: (script: SavedScript) => void;
  onLaunchAgent: (agentId: string) => void;
  onSelectModel: (connectionId: string, model: string) => void;
  onOpenBookmark: (relativePath: string) => void;
  onToggleTheme: () => void;
  onLockVault: () => void;
}

export function CommandPalette({
  open,
  onClose,
  navItems,
  scripts,
  agents,
  connections,
  bookmarks,
  darkMode,
  onNavigate,
  onRunMacro,
  onLaunchAgent,
  onSelectModel,
  onOpenBookmark,
  onToggleTheme,
  onLockVault,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const { mPath, mText } = usePrivacy();

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteActionItem[]>(() => {
    const list: PaletteActionItem[] = [];

    for (const nav of navItems) {
      list.push({
        id: `nav-${nav.id}`,
        group: 'Panels',
        label: `Go to ${nav.label}`,
        subtitle: nav.breadcrumb,
        onSelect: () => onNavigate(nav.id),
      });
    }

    for (const s of scripts) {
      list.push({
        id: `macro-${s.id}`,
        group: 'Macros',
        label: `Run Macro: ${s.name}`,
        subtitle: s.command,
        onSelect: () => onRunMacro(s),
      });
    }

    for (const a of agents.filter((ag) => ag.active)) {
      list.push({
        id: `agent-${a.id}`,
        group: 'Agents',
        label: `Switch Agent: ${a.name}`,
        subtitle: a.role,
        onSelect: () => onLaunchAgent(a.id),
      });
    }

    for (const conn of connections.filter((c) => c.enabled)) {
      for (const m of conn.models.slice(0, 6)) {
        list.push({
          id: `model-${conn.id}-${m}`,
          group: 'Models',
          label: `Model: ${m}`,
          subtitle: mText(conn.name),
          onSelect: () => onSelectModel(conn.id, m),
        });
      }
    }

    for (const bm of bookmarks) {
      list.push({
        id: `bm-${bm.id}`,
        group: 'Bookmarks',
        label: `Open Folder: ${bm.name}`,
        subtitle: bm.relativePath ? mPath(bm.relativePath) : 'Workspace Root',
        onSelect: () => onOpenBookmark(bm.relativePath),
      });
    }

    list.push(
      {
        id: 'act-theme',
        group: 'Quick Actions',
        label: darkMode ? 'Switch to Paper Light Mode' : 'Switch to Linux TTY Dark Mode',
        subtitle: 'Toggle MoneyDeck visual theme',
        onSelect: onToggleTheme,
      },
      {
        id: 'act-lock',
        group: 'Quick Actions',
        label: 'Lock MoneyDeck Vault',
        subtitle: 'Clear active session token immediately',
        onSelect: onLockVault,
      }
    );

    return list;
  }, [
    navItems,
    scripts,
    agents,
    connections,
    bookmarks,
    darkMode,
    onNavigate,
    onRunMacro,
    onLaunchAgent,
    onSelectModel,
    onOpenBookmark,
    onToggleTheme,
    onLockVault,
    mPath,
    mText,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 18);
    return items
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [items, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  function executeItem(item: PaletteActionItem | undefined) {
    if (!item) return;
    onClose();
    item.onSelect();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((prev) => Math.min(filtered.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(filtered[selectedIdx]);
    }
  }

  function renderIcon(group: PaletteActionItem['group']) {
    if (group === 'Macros') return <Terminal className="w-3.5 h-3.5 text-[#3FB950] shrink-0" />;
    if (group === 'Agents') return <Bot className="w-3.5 h-3.5 text-[#58A6FF] shrink-0" />;
    if (group === 'Models') return <Sparkles className="w-3.5 h-3.5 text-[#D29922] shrink-0" />;
    if (group === 'Bookmarks') return <Folder className="w-3.5 h-3.5 text-[#58A6FF] shrink-0" />;
    if (group === 'Quick Actions') {
      return darkMode ? (
        <Sun className="w-3.5 h-3.5 text-[#D29922] shrink-0" />
      ) : (
        <Moon className="w-3.5 h-3.5 text-[#58A6FF] shrink-0" />
      );
    }
    return <Lock className="w-3.5 h-3.5 text-[#8B98A5] shrink-0" />;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4 bg-black/70 font-mono"
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Palette"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#3FB950]/60 tui-pane shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="px-3.5 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
          <label htmlFor="command-palette-input" className="sr-only">
            Search panels, macros, agents, models, and actions
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to panel, macro, AI agent, model, or folder..."
            className="flex-1 bg-transparent text-xs text-[#111820] dark:text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1 text-[#64748B] hover:text-[#111820] dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto console-scroll divide-y divide-[#CBD2D9]/50 dark:divide-[#263038]/60">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B98A5]">
              No matching command, macro, agent, or panel.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => executeItem(item)}
                  className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left transition-colors ${
                    active
                      ? 'bg-[#111820] text-white dark:bg-[#161D24] dark:text-[#3FB950]'
                      : 'text-[#111820] dark:text-[#E6EDF3] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {renderIcon(item.group)}
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{item.label}</div>
                      <div
                        className={`text-[10px] truncate ${
                          active ? 'text-[#94A3B8] dark:text-[#8B98A5]' : 'text-[#64748B] dark:text-[#8B98A5]'
                        }`}
                      >
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] uppercase opacity-70 shrink-0">{item.group}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-3.5 py-1.5 border-t border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#8B98A5]">
          <span>↑↓ Navigate · Enter Execute · Esc Close</span>
          <span>Ctrl+K / Cmd+K</span>
        </div>
      </div>
    </div>
  );
}
