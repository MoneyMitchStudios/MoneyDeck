import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Folder,
  FileCode2,
  ArrowUp,
  RefreshCw,
  Save,
  FilePlus,
  FolderPlus,
  Terminal,
  Send,
  Search,
  Check,
  AlertTriangle,
  Bookmark,
  X,
  Plus,
  Trash2,
  HardDrive,
  Pencil,
  GitCompare,
  WrapText,
  FileSearch,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { computeLineDiff } from '../lib/textDiff';
import type {
  AttachedFileContext,
  WorkspaceBookmark,
  WorkspaceEntry,
  WorkspaceFileContent,
  WorkspaceProfile,
  WorkspaceSearchMatch,
} from '../types/moneydeck';

interface WorkspaceViewProps {
  token: string;
  activeCwd: string;
  initialDir?: string;
  bookmarks: WorkspaceBookmark[];
  workspaces?: WorkspaceProfile[];
  activeWorkspaceId?: string;
  onWorkspaceChanged?: (activeId: string, activeRoot: string, list: WorkspaceProfile[]) => void;
  onUpdateBookmarks: (bookmarks: WorkspaceBookmark[]) => void;
  onSetWorkbenchCwd: (relativeDir: string) => void;
  onSendFileToGemini: (file: AttachedFileContext) => void;
  onAuditUpdated: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkspaceView({
  token,
  activeCwd,
  initialDir,
  bookmarks,
  workspaces: externalWorkspaces,
  activeWorkspaceId: externalActiveId,
  onWorkspaceChanged,
  onUpdateBookmarks,
  onSetWorkbenchCwd,
  onSendFileToGemini,
  onAuditUpdated,
}: WorkspaceViewProps) {
  const { mPath } = usePrivacy();
  const { pushToast } = useToast();

  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [currentDir, setCurrentDir] = useState('');
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [loadingTree, setLoadingTree] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Find-in-Files across workspace
  const [explorerMode, setExplorerMode] = useState<'tree' | 'find'>('tree');
  const [findQuery, setFindQuery] = useState('');
  const [findMatches, setFindMatches] = useState<WorkspaceSearchMatch[]>([]);
  const [searchingFiles, setSearchingFiles] = useState(false);

  // Multi-Workspace state
  const [localWorkspaces, setLocalWorkspaces] = useState<WorkspaceProfile[]>(
    externalWorkspaces ?? []
  );
  const [localActiveWsId, setLocalActiveWsId] = useState<string>(
    externalActiveId ?? 'ws-primary'
  );
  const [showNewWsForm, setShowNewWsForm] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsPath, setNewWsPath] = useState('workspaces/project-alpha');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);

  // Editor & unsaved guard state
  const [selectedFile, setSelectedFile] = useState<WorkspaceFileContent | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [wordWrap, setWordWrap] = useState(true);
  const [showDiff, setShowDiff] = useState(false);
  const [pendingOpenPath, setPendingOpenPath] = useState<string | null>(null);

  // Inline create / rename / delete controls
  const [createMode, setCreateMode] = useState<'none' | 'file' | 'folder'>('none');
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);

  const isDirty = selectedFile !== null && editorContent !== selectedFile.content;

  const loadDirectory = useCallback(
    async (dirPath: string) => {
      setLoadingTree(true);
      setTreeError(null);
      try {
        const res = await api.getWorkspaceTree(token, dirPath);
        setWorkspaceRoot(res.workspaceRoot);
        setCurrentDir(res.currentDir);
        setEntries(res.entries);
      } catch (err) {
        setTreeError(err instanceof ApiError ? err.message : 'Unable to read workspace directory.');
      } finally {
        setLoadingTree(false);
      }
    },
    [token]
  );

  const loadWorkspacesList = useCallback(async () => {
    try {
      const res = await api.getWorkspaces(token);
      setLocalWorkspaces(res.workspaces);
      setLocalActiveWsId(res.activeWorkspaceId);
      setWorkspaceRoot(res.activeWorkspaceRoot);
    } catch {
      // Ignore
    }
  }, [token]);

  useEffect(() => {
    loadWorkspacesList();
    loadDirectory(initialDir ?? '');
  }, [loadWorkspacesList, loadDirectory, initialDir]);

  useEffect(() => {
    if (externalWorkspaces && externalWorkspaces.length > 0) {
      setLocalWorkspaces(externalWorkspaces);
    }
    if (externalActiveId) {
      setLocalActiveWsId(externalActiveId);
    }
  }, [externalWorkspaces, externalActiveId]);

  const handleSaveFile = useCallback(async () => {
    if (!selectedFile || savingFile || !isDirty || selectedFile.truncated) return;
    setSavingFile(true);
    setFileError(null);
    setSaveSuccess(null);
    try {
      const res = await api.saveWorkspaceFile(token, selectedFile.relativePath, editorContent);
      setSelectedFile(res.file);
      setEditorContent(res.file.content);
      setShowDiff(false);
      setSaveSuccess(`Saved ${res.file.name} (${formatBytes(res.file.size)})`);
      pushToast(`Saved ${res.file.name}`, 'success');
      onAuditUpdated();
      loadDirectory(currentDir);
      setTimeout(() => setSaveSuccess(null), 2400);
    } catch (err) {
      setFileError(err instanceof ApiError ? err.message : 'Failed to save file.');
    } finally {
      setSavingFile(false);
    }
  }, [selectedFile, savingFile, isDirty, token, editorContent, pushToast, onAuditUpdated, loadDirectory, currentDir]);

  // Ctrl+S / Cmd+S keyboard shortcut inside Files & Editor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && selectedFile && isDirty) {
        e.preventDefault();
        void handleSaveFile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedFile, isDirty, handleSaveFile]);

  async function handleSwitchWorkspace(wsId: string) {
    setTreeError(null);
    try {
      const res = await api.switchWorkspace(token, wsId);
      setLocalWorkspaces(res.workspaces);
      setLocalActiveWsId(res.activeWorkspaceId);
      setWorkspaceRoot(res.activeWorkspaceRoot);
      setSelectedFile(null);
      setEditorContent('');
      setShowDiff(false);
      onWorkspaceChanged?.(res.activeWorkspaceId, res.activeWorkspaceRoot, res.workspaces);
      onAuditUpdated();
      await loadDirectory('');
    } catch (err) {
      setTreeError(err instanceof ApiError ? err.message : 'Failed to switch workspace.');
    }
  }

  async function handleCreateNewWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!newWsName.trim() || !newWsPath.trim() || creatingWs) return;
    setCreatingWs(true);
    setTreeError(null);
    try {
      const res = await api.createWorkspace(token, {
        name: newWsName.trim(),
        rootPath: newWsPath.trim(),
        description: newWsDesc.trim() || 'Custom confined workspace directory.',
        activate: true,
      });
      setLocalWorkspaces(res.workspaces);
      setLocalActiveWsId(res.activeWorkspaceId);
      setWorkspaceRoot(res.activeWorkspaceRoot);
      setShowNewWsForm(false);
      setNewWsName('');
      setNewWsPath('workspaces/new-project');
      setNewWsDesc('');
      setSelectedFile(null);
      onWorkspaceChanged?.(res.activeWorkspaceId, res.activeWorkspaceRoot, res.workspaces);
      onAuditUpdated();
      await loadDirectory('');
      pushToast('Created and switched workspace.', 'success');
    } catch (err) {
      setTreeError(err instanceof ApiError ? err.message : 'Failed to create workspace.');
    } finally {
      setCreatingWs(false);
    }
  }

  async function handleDeleteWorkspace(wsId: string) {
    try {
      const res = await api.deleteWorkspace(token, wsId);
      setLocalWorkspaces(res.workspaces);
      setLocalActiveWsId(res.activeWorkspaceId);
      setWorkspaceRoot(res.activeWorkspaceRoot);
      onWorkspaceChanged?.(res.activeWorkspaceId, res.activeWorkspaceRoot, res.workspaces);
      await loadDirectory('');
      pushToast('Workspace profile removed.', 'info');
    } catch (err) {
      setTreeError(err instanceof ApiError ? err.message : 'Unable to delete workspace.');
    }
  }

  const isCurrentBookmarked = bookmarks.some((b) => b.relativePath === currentDir);

  function handleToggleBookmarkCurrent() {
    if (isCurrentBookmarked) {
      if (!currentDir) return;
      onUpdateBookmarks(bookmarks.filter((b) => b.relativePath !== currentDir));
      return;
    }
    const label = currentDir ? currentDir.split('/').pop() || currentDir : 'Workspace Root';
    onUpdateBookmarks([
      ...bookmarks,
      { id: `bm-${Date.now()}`, name: label.slice(0, 32), relativePath: currentDir },
    ]);
  }

  async function executeOpenFile(relativePath: string) {
    setPendingOpenPath(null);
    setLoadingFile(true);
    setFileError(null);
    setSaveSuccess(null);
    setShowDiff(false);
    try {
      const res = await api.getWorkspaceFile(token, relativePath);
      setSelectedFile(res.file);
      setEditorContent(res.file.content);
    } catch (err) {
      setFileError(err instanceof ApiError ? err.message : 'Unable to open file.');
    } finally {
      setLoadingFile(false);
    }
  }

  function handleOpenFile(relativePath: string) {
    if (selectedFile?.relativePath === relativePath) return;
    if (isDirty) {
      setPendingOpenPath(relativePath);
      return;
    }
    void executeOpenFile(relativePath);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = createName.trim().replace(/^[/\\]+/, '');
    if (!cleaned || creating) return;

    const targetRel = currentDir ? `${currentDir}/${cleaned}` : cleaned;
    setCreating(true);
    setTreeError(null);
    setFileError(null);
    try {
      if (createMode === 'folder') {
        await api.createWorkspaceFolder(token, targetRel);
        await loadDirectory(currentDir);
        pushToast(`Created folder ${cleaned}`, 'success');
      } else if (createMode === 'file') {
        const starter = cleaned.endsWith('.ps1')
          ? '# MoneyDeck PowerShell Script\nGet-Location\n'
          : '';
        const res = await api.createWorkspaceFile(token, targetRel, starter);
        setSelectedFile(res.file);
        setEditorContent(res.file.content);
        onAuditUpdated();
        await loadDirectory(currentDir);
        pushToast(`Created file ${cleaned}`, 'success');
      }
      setCreateMode('none');
      setCreateName('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to create item.';
      setTreeError(msg);
    } finally {
      setCreating(false);
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!renamingPath || !renameValue.trim()) return;
    const parentParts = renamingPath.split('/').slice(0, -1);
    const newRel = [...parentParts, renameValue.trim().replace(/^[/\\]+/, '')].join('/');
    setTreeError(null);
    try {
      await api.renameWorkspaceEntry(token, renamingPath, newRel);
      if (selectedFile?.relativePath === renamingPath) {
        await executeOpenFile(newRel);
      }
      setRenamingPath(null);
      setRenameValue('');
      onAuditUpdated();
      await loadDirectory(currentDir);
      pushToast(`Renamed to ${renameValue.trim()}`, 'success');
    } catch (err) {
      setTreeError(err instanceof ApiError ? err.message : 'Rename failed.');
    }
  }

  async function handleConfirmDelete(relPath: string) {
    setTreeError(null);
    try {
      await api.deleteWorkspaceEntry(token, relPath);
      if (selectedFile?.relativePath === relPath) {
        setSelectedFile(null);
        setEditorContent('');
      }
      setConfirmDeletePath(null);
      onAuditUpdated();
      await loadDirectory(currentDir);
      pushToast(`Deleted ${relPath.split('/').pop()}`, 'info');
    } catch (err) {
      setTreeError(err instanceof ApiError ? err.message : 'Delete failed.');
    }
  }

  async function handleFindInFiles(e: React.FormEvent) {
    e.preventDefault();
    const q = findQuery.trim();
    if (!q || searchingFiles) return;
    setSearchingFiles(true);
    setTreeError(null);
    try {
      const res = await api.searchWorkspaceFiles(token, q);
      setFindMatches(res.matches);
    } catch (err) {
      setTreeError(err instanceof ApiError ? err.message : 'Workspace search failed.');
    } finally {
      setSearchingFiles(false);
    }
  }

  const breadcrumbs = useMemo(() => {
    if (!currentDir) return [];
    const parts = currentDir.split('/').filter(Boolean);
    return parts.map((label, idx) => ({
      label,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [currentDir]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((item) => item.name.toLowerCase().includes(q));
  }, [entries, search]);

  const diffLines = useMemo(() => {
    if (!showDiff || !selectedFile) return [];
    return computeLineDiff(selectedFile.content, editorContent).lines;
  }, [showDiff, selectedFile, editorContent]);

  const lineCount = useMemo(() => editorContent.split('\n').length, [editorContent]);

  function goUpDirectory() {
    if (!currentDir) return;
    const parts = currentDir.split('/').filter(Boolean);
    parts.pop();
    loadDirectory(parts.join('/'));
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Multi-Workspace Switcher & "+ Add Workspace" Manager Bar */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Multi-Workspace Manager ({localWorkspaces.length} Workspaces)
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Active Root: <code className="text-[#111820] dark:text-[#3FB950]">{mPath(workspaceRoot)}</code>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowNewWsForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{showNewWsForm ? 'Close Form' : 'Add New Workspace'}</span>
          </button>
        </div>

        {/* Workspace Profiles Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {localWorkspaces.map((ws) => {
            const isActive = ws.id === localActiveWsId;
            return (
              <div
                key={ws.id}
                className={`p-2.5 tui-pane border flex items-start justify-between gap-2 transition-colors ${
                  isActive
                    ? 'border-[#111820] bg-[#F8FAFC] dark:border-[#3FB950] dark:bg-[#161D24]'
                    : 'border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSwitchWorkspace(ws.id)}
                  className="text-left flex-1 min-w-0"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3] truncate">
                      {ws.name}
                    </span>
                    {isActive && (
                      <span className="px-1.5 py-0.5 text-[9px] font-bold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#1D4ED8] dark:text-[#58A6FF] truncate mt-0.5">
                    {mPath(ws.rootPath)}
                  </p>
                  <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate mt-0.5">
                    {ws.description}
                  </p>
                </button>
                {!ws.isBuiltIn && (
                  <button
                    type="button"
                    onClick={() => handleDeleteWorkspace(ws.id)}
                    aria-label={`Remove workspace ${ws.name}`}
                    className="p-1 text-[#64748B] hover:text-[#F85149]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Add New Workspace Form */}
        {showNewWsForm && (
          <form
            onSubmit={handleCreateNewWorkspace}
            className="pt-3 border-t border-[#CBD2D9] dark:border-[#263038] grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
          >
            <div className="md:col-span-3">
              <label className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1">
                Workspace Name
              </label>
              <input
                type="text"
                required
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="e.g. Client Project Alpha"
                className="w-full px-2.5 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1">
                Folder Path (Subfolder or Windows Drive e.g. X:\MD-Workspace\Alpha)
              </label>
              <input
                type="text"
                required
                value={newWsPath}
                onChange={(e) => setNewWsPath(e.target.value)}
                placeholder="workspaces/project-alpha or X:\MD-Workspace\Alpha"
                className="w-full px-2.5 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1">
                Description
              </label>
              <input
                type="text"
                value={newWsDesc}
                onChange={(e) => setNewWsDesc(e.target.value)}
                placeholder="Scripts, configs & repos"
                className="w-full px-2.5 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={creatingWs}
                className="w-full px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
              >
                {creatingWs ? 'Creating...' : 'Create & Switch'}
              </button>
            </div>
          </form>
        )}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 xl:items-stretch">
        {/* Left 5 cols: Directory Explorer + Find-in-Files */}
        <section className="xl:col-span-5 flex flex-col bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Workspace Explorer
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate">
                {mPath(workspaceRoot || 'Confined Workspace Root')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setExplorerMode((m) => (m === 'tree' ? 'find' : 'tree'))}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium tui-pane border whitespace-nowrap ${
                  explorerMode === 'find'
                    ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] dark:border-[#FF8A00] dark:bg-[#FF8A00]/20 dark:text-[#FF8A00]'
                    : 'border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3]'
                }`}
              >
                <FileSearch className="w-3 h-3" aria-hidden="true" />
                <span>{explorerMode === 'find' ? 'Files' : 'Find in Files'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExplorerMode('tree');
                  setCreateMode(createMode === 'file' ? 'none' : 'file');
                  setCreateName('');
                }}
                aria-label="New script or text file"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] whitespace-nowrap"
              >
                <FilePlus className="w-3 h-3" aria-hidden="true" />
                <span>New File</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExplorerMode('tree');
                  setCreateMode(createMode === 'folder' ? 'none' : 'folder');
                  setCreateName('');
                }}
                aria-label="New folder"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] whitespace-nowrap"
              >
                <FolderPlus className="w-3 h-3" aria-hidden="true" />
                <span>Folder</span>
              </button>
              <button
                type="button"
                onClick={() => loadDirectory(currentDir)}
                aria-label="Refresh directory listing"
                className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          {explorerMode === 'find' ? (
            <div className="flex-1 flex flex-col">
              <form
                onSubmit={handleFindInFiles}
                className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] flex items-center gap-2"
              >
                <input
                  type="text"
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  placeholder="Search text across workspace files..."
                  className="flex-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                />
                <button
                  type="submit"
                  disabled={searchingFiles || !findQuery.trim()}
                  className="px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  {searchingFiles ? 'Searching...' : 'Search'}
                </button>
              </form>
              <div className="flex-1 min-h-[420px] max-h-[580px] overflow-y-auto console-scroll divide-y divide-[#CBD2D9]/60 dark:divide-[#263038]/60">
                {findMatches.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B98A5]">
                    Enter a term above to search inside text, code, and PowerShell files across the active workspace.
                  </p>
                ) : (
                  findMatches.map((m, idx) => (
                    <button
                      key={`${m.relativePath}-${m.lineNumber}-${idx}`}
                      type="button"
                      onClick={() => handleOpenFile(m.relativePath)}
                      className="w-full px-4 py-2 text-left hover:bg-[#F8FAFC] dark:hover:bg-[#161D24] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#1D4ED8] dark:text-[#58A6FF] truncate">
                          {mPath(m.relativePath)}
                        </span>
                        <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums shrink-0">
                          L{m.lineNumber}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#475569] dark:text-[#C9D1D9] truncate">
                        {m.lineText}
                      </p>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Breadcrumb + Console CWD action */}
              <div className="px-4 py-2 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <nav className="flex items-center flex-wrap gap-1 min-w-0" aria-label="Workspace path">
                  <button
                    type="button"
                    onClick={() => loadDirectory('')}
                    className="text-[#1D4ED8] dark:text-[#58A6FF] hover:underline font-semibold"
                  >
                    root
                  </button>
                  {breadcrumbs.map((crumb) => (
                    <React.Fragment key={crumb.path}>
                      <span className="text-[#94A3B8] dark:text-[#4B5865]" aria-hidden="true">
                        /
                      </span>
                      <button
                        type="button"
                        onClick={() => loadDirectory(crumb.path)}
                        className="text-[#1D4ED8] dark:text-[#58A6FF] hover:underline truncate max-w-[140px]"
                      >
                        {crumb.label}
                      </button>
                    </React.Fragment>
                  ))}
                </nav>

                <button
                  type="button"
                  onClick={() => onSetWorkbenchCwd(currentDir)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] whitespace-nowrap shrink-0"
                >
                  <Terminal className="w-3 h-3" aria-hidden="true" />
                  <span>{activeCwd === currentDir ? 'Active Console Dir' : 'Open in Console'}</span>
                </button>
              </div>

              {/* Bookmarked Folders Quick Strip */}
              <div className="px-4 py-1.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0A0D0F] flex items-center gap-1.5 overflow-x-auto text-[11px]">
                <span className="text-[#64748B] dark:text-[#8B98A5] shrink-0">Bookmarks:</span>
                {bookmarks.map((bm) => (
                  <span
                    key={bm.id}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 tui-pane border shrink-0 ${
                      currentDir === bm.relativePath
                        ? 'border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] font-semibold'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#C9D1D9]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => loadDirectory(bm.relativePath)}
                      className="hover:underline whitespace-nowrap"
                    >
                      {bm.name}
                    </button>
                    {bm.relativePath !== '' && (
                      <button
                        type="button"
                        onClick={() => onUpdateBookmarks(bookmarks.filter((b) => b.id !== bm.id))}
                        aria-label={`Remove bookmark ${bm.name}`}
                        className="text-[#64748B] hover:text-[#F85149]"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </span>
                ))}
                <button
                  type="button"
                  onClick={handleToggleBookmarkCurrent}
                  className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#1D4ED8] dark:text-[#58A6FF] hover:border-[#58A6FF] whitespace-nowrap shrink-0"
                >
                  <Bookmark className="w-2.5 h-2.5" aria-hidden="true" />
                  <span>{isCurrentBookmarked ? 'Bookmarked' : '+ Bookmark Here'}</span>
                </button>
              </div>

              {/* Inline New File / Folder Form */}
              {createMode !== 'none' && (
                <form
                  onSubmit={handleCreateSubmit}
                  className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#FFFBEB] dark:bg-[#161D24] flex items-center gap-2"
                >
                  <label htmlFor="workspace-create-name" className="sr-only">
                    {createMode === 'folder' ? 'New folder name' : 'New file name'}
                  </label>
                  <input
                    id="workspace-create-name"
                    type="text"
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder={createMode === 'folder' ? 'scripts-folder' : 'check-disk.ps1'}
                    className="flex-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1 text-xs text-[#111820] dark:text-[#E6EDF3]"
                  />
                  <button
                    type="submit"
                    disabled={creating || !createName.trim()}
                    className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45 whitespace-nowrap"
                  >
                    {creating ? 'Saving...' : 'Create'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateMode('none')}
                    className="px-2 py-1 text-[11px] text-[#475569] dark:text-[#8B98A5]"
                  >
                    Cancel
                  </button>
                </form>
              )}

              {/* Filter input */}
              <div className="px-4 py-2 border-b border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]">
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <label htmlFor="workspace-filter-input" className="sr-only">
                    Filter files in current folder
                  </label>
                  <input
                    id="workspace-filter-input"
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter current directory..."
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] pl-8 pr-3 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                  />
                </div>
              </div>

              {treeError && (
                <div
                  role="alert"
                  className="px-4 py-2 bg-[#FEF2F2] dark:bg-[#2A1215] border-b border-[#FECACA] dark:border-[#F85149]/50 text-xs text-[#B91C1C] dark:text-[#F85149] flex items-center gap-2"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{treeError}</span>
                </div>
              )}

              {/* Entry List with inline Rename & Delete */}
              <div className="flex-1 min-h-[420px] max-h-[580px] overflow-y-auto console-scroll divide-y divide-[#CBD2D9]/60 dark:divide-[#263038]/60">
                {currentDir && (
                  <button
                    type="button"
                    onClick={goUpDirectory}
                    className="w-full px-4 py-2 flex items-center gap-2.5 text-left text-xs text-[#475569] dark:text-[#8B98A5] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]"
                  >
                    <ArrowUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>.. (Parent Directory)</span>
                  </button>
                )}

                {loadingTree ? (
                  <div className="p-4 text-xs text-[#64748B] dark:text-[#8B98A5]">
                    Scanning confined workspace...
                  </div>
                ) : filteredEntries.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B98A5]">
                    No matching files or folders here. Create a new `.ps1` script or folder above.
                  </div>
                ) : (
                  filteredEntries.map((item) => {
                    const isSelected = selectedFile?.relativePath === item.relativePath;
                    const isRenaming = renamingPath === item.relativePath;
                    const isConfirmingDel = confirmDeletePath === item.relativePath;
                    return (
                      <div
                        key={item.relativePath}
                        className={`px-4 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                          isSelected
                            ? 'bg-[#EAECE8] dark:bg-[#161D24] text-[#111820] dark:text-[#3FB950] font-semibold'
                            : 'text-[#111820] dark:text-[#C9D1D9] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60'
                        }`}
                      >
                        {isRenaming ? (
                          <form onSubmit={handleRenameSubmit} className="flex items-center gap-1.5 flex-1">
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className="flex-1 tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-white dark:bg-[#07090B] px-2 py-0.5 text-xs"
                              autoFocus
                            />
                            <button
                              type="submit"
                              className="px-2 py-0.5 text-[10px] font-semibold bg-[#1E6F3C] text-white tui-pane"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingPath(null)}
                              className="px-1.5 py-0.5 text-[10px] text-[#64748B]"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                if (item.type === 'directory') {
                                  loadDirectory(item.relativePath);
                                } else {
                                  handleOpenFile(item.relativePath);
                                }
                              }}
                              className="flex items-center gap-2 min-w-0 flex-1 text-left"
                            >
                              {item.type === 'directory' ? (
                                <Folder
                                  className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF] shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FileCode2
                                  className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950] shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">{item.name}</span>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[10px] text-[#64748B] dark:text-[#8B98A5] tabular-nums whitespace-nowrap">
                                {item.type === 'directory' ? 'DIR' : formatBytes(item.size)}
                              </span>
                              {isConfirmingDel ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmDelete(item.relativePath)}
                                    className="px-1.5 py-0.5 text-[10px] font-bold bg-[#B91C1C] text-white tui-pane"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePath(null)}
                                    className="px-1 py-0.5 text-[10px] text-[#64748B]"
                                  >
                                    No
                                  </button>
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRenamingPath(item.relativePath);
                                      setRenameValue(item.name);
                                      setConfirmDeletePath(null);
                                    }}
                                    aria-label={`Rename ${item.name}`}
                                    className="p-0.5 text-[#64748B] hover:text-[#0284C7] dark:hover:text-[#FF8A00]"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDeletePath(item.relativePath);
                                      setRenamingPath(null);
                                    }}
                                    aria-label={`Delete ${item.name}`}
                                    className="p-0.5 text-[#64748B] hover:text-[#B91C1C] dark:hover:text-[#F85149]"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </section>

        {/* Right 7 cols: File Inspector, Line-Numbered Editor & Diff Before Save */}
        <section className="xl:col-span-7 flex flex-col bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3] truncate">
                {selectedFile ? mPath(selectedFile.relativePath) : 'File Inspector & Script Editor'}
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                {selectedFile
                  ? `${formatBytes(selectedFile.size)} · ${lineCount} lines · modified ${new Date(selectedFile.modifiedAt).toLocaleString()}${isDirty ? ' · unsaved changes (Ctrl+S)' : ''}`
                  : 'Select any text or PowerShell file on the left to view, edit, diff, or send to AI'}
              </p>
            </div>

            {selectedFile && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setWordWrap((w) => !w)}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border ${
                    wordWrap
                      ? 'border-[#0284C7] text-[#0369A1] dark:border-[#FF8A00] dark:text-[#FF8A00]'
                      : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                  }`}
                >
                  <WrapText className="w-3 h-3" aria-hidden="true" />
                  <span>Wrap</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDiff((d) => !d)}
                  disabled={!isDirty}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border disabled:opacity-45 ${
                    showDiff
                      ? 'border-[#B45309] bg-[#FFFBEB] text-[#B45309] dark:border-[#FF8A00] dark:bg-[#1E140A] dark:text-[#FF8A00] font-semibold'
                      : 'border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3]'
                  }`}
                >
                  <GitCompare className="w-3 h-3" aria-hidden="true" />
                  <span>{showDiff ? 'Edit' : 'Diff'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSendFileToGemini({
                      relativePath: selectedFile.relativePath,
                      content: editorContent.slice(0, 6000),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#1D4ED8] dark:border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF] bg-white dark:bg-[#101418] hover:bg-[#EFF6FF] dark:hover:bg-[#161D24] whitespace-nowrap"
                >
                  <Send className="w-3 h-3" aria-hidden="true" />
                  <span>Send to AI</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveFile}
                  disabled={savingFile || !isDirty || selectedFile.truncated}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45 whitespace-nowrap"
                >
                  <Save className="w-3 h-3" aria-hidden="true" />
                  <span>{savingFile ? 'Saving...' : 'Save File'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Unsaved Changes Guard Banner */}
          {pendingOpenPath && (
            <div
              role="alert"
              className="px-4 py-2.5 bg-[#FFFBEB] dark:bg-[#221A0B] border-b border-[#F59E0B] dark:border-[#FF8A00] flex flex-wrap items-center justify-between gap-2 text-xs text-[#B45309] dark:text-[#FF8A00]"
            >
              <span>
                You have unsaved changes in <strong>{selectedFile?.name}</strong>. Discard changes and open{' '}
                <strong>{pendingOpenPath.split('/').pop()}</strong>?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingOpenPath(null)}
                  className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3]"
                >
                  Stay &amp; Save
                </button>
                <button
                  type="button"
                  onClick={() => executeOpenFile(pendingOpenPath)}
                  className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#B91C1C] bg-[#B91C1C] text-white"
                >
                  Discard &amp; Open
                </button>
              </div>
            </div>
          )}

          {fileError && (
            <div
              role="alert"
              className="px-4 py-2 bg-[#FEF2F2] dark:bg-[#2A1215] border-b border-[#FECACA] dark:border-[#F85149]/50 text-xs text-[#B91C1C] dark:text-[#F85149]"
            >
              {fileError}
            </div>
          )}

          {saveSuccess && (
            <div className="px-4 py-2 bg-[#ECFDF5] dark:bg-[#0F2417] border-b border-[#A7F3D0] dark:border-[#3FB950]/50 text-xs text-[#1E6F3C] dark:text-[#3FB950] flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{saveSuccess}</span>
            </div>
          )}

          {selectedFile?.truncated && (
            <div className="px-4 py-2 bg-[#FFFBEB] dark:bg-[#221A0B] border-b border-[#F59E0B]/50 text-[11px] text-[#B45309] dark:text-[#D29922]">
              Preview truncated at 200 KB (read-only to prevent data loss).
            </div>
          )}

          <div className="flex-1 flex flex-col bg-[#07090B] min-h-[460px] max-h-[620px] overflow-hidden">
            {loadingFile ? (
              <div className="p-6 text-xs text-[#8B98A5]">Loading file contents...</div>
            ) : !selectedFile ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 text-[#8B98A5]">
                <p className="text-xs font-semibold text-[#E6EDF3]">
                  Confined Workspace Editor Ready
                </p>
                <p className="text-[11px] max-w-md leading-relaxed">
                  Secret files (.env, .moneydeck-state.json) and external drives outside your configured workspace root are strictly blocked by the server.
                </p>
              </div>
            ) : showDiff ? (
              <div className="flex-1 overflow-auto console-scroll p-3 text-xs leading-relaxed">
                <p className="text-[11px] text-[#8B98A5] mb-2">
                  Diff Preview before saving ({diffLines.filter((l) => l.type !== 'equal').length} changed lines):
                </p>
                {diffLines.map((line, i) => (
                  <div
                    key={i}
                    className={`px-2 py-0.5 font-mono whitespace-pre-wrap break-all ${
                      line.type === 'add'
                        ? 'bg-[#0F2417] text-[#3FB950]'
                        : line.type === 'remove'
                          ? 'bg-[#2A1215] text-[#F85149]'
                          : 'text-[#8B98A5]'
                    }`}
                  >
                    <span className="inline-block w-4 select-none opacity-75">
                      {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                    </span>
                    {line.text}
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex-1 flex overflow-auto console-scroll">
                {/* Synchronized Line-Number Gutter */}
                <div
                  aria-hidden="true"
                  className="select-none bg-[#0B0F13] border-r border-[#1E262E] text-[#64748B] text-right py-4 px-2.5 text-xs leading-relaxed tabular-nums shrink-0"
                >
                  {Array.from({ length: lineCount }, (_, idx) => (
                    <div key={idx}>{idx + 1}</div>
                  ))}
                </div>
                <label className="flex-1 flex flex-col min-w-0">
                  <span className="sr-only">File content editor for {selectedFile.name}</span>
                  <textarea
                    value={editorContent}
                    onChange={(e) => setEditorContent(e.target.value)}
                    readOnly={selectedFile.truncated}
                    spellCheck={false}
                    wrap={wordWrap ? 'soft' : 'off'}
                    className={`flex-1 w-full bg-[#07090B] text-[#E6EDF3] font-mono text-xs leading-relaxed p-4 resize-none focus:outline-none ${
                      wordWrap ? 'whitespace-pre-wrap' : 'whitespace-pre overflow-x-auto'
                    }`}
                  />
                </label>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
