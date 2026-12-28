import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createEmptyBoxes,
  createEmptyPage,
  loadPages,
  loadTheme,
  normalizePages,
  savePages,
  saveTheme,
} from './utils/storage';
import {
  createSyncGist,
  loadSyncConfig,
  pullSyncGist,
  pushSyncGist,
  saveSyncConfig,
} from './utils/gistSync';
import { downloadFile, todayISO } from './utils/format';

const LONG_PRESS_MS = 420;
const QUICK_MULTS = ['1.3', '1.5', '2'];

function formatAmount(val) {
  if (!Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  return val.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: abs >= 1000 ? 0 : 2,
  });
}

function formatLastSynced(ts, now) {
  if (!ts) return 'Not synced yet';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
  });
}

export default function App() {
  const [initialPages] = useState(() => loadPages());
  const [pages, setPages] = useState(initialPages);
  const [activePageId, setActivePageId] = useState(initialPages[0]?.id || null);
  const [theme, setTheme] = useState(() => loadTheme());
  const [confirmResetPage, setConfirmResetPage] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());

  // Page rename / delete / long-press color UI
  const [renamingPageId, setRenamingPageId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeletePageId, setConfirmDeletePageId] = useState(null);
  const [colorMenuPageId, setColorMenuPageId] = useState(null);
  const [pressingPageId, setPressingPageId] = useState(null);
  const pagePressTimerRef = useRef(null);
  const didLongPressPageRef = useRef(false);

  // Long-press color menu
  const [colorMenuBox, setColorMenuBox] = useState(null); // box num (1..25) or null
  const [pressingBox, setPressingBox] = useState(null);
  const pressTimerRef = useRef(null);
  const didLongPressRef = useRef(false);

  // Note modal state (add / edit / delete note)
  const [noteModalBoxNum, setNoteModalBoxNum] = useState(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteDateDraft, setNoteDateDraft] = useState('');
  const [noteColorDraft, setNoteColorDraft] = useState(null);
  const noteInputRef = useRef(null);

  // Sync (JSON Export / Import + GitHub Gist Auto-Sync)
  const importInputRef = useRef(null);
  const [syncMsg, setSyncMsg] = useState(null); // { text, isError }
  const syncTimerRef = useRef(null);

  const [syncConfig, setSyncConfig] = useState(() => loadSyncConfig());
  const [syncState, setSyncState] = useState(() => (loadSyncConfig() ? 'idle' : 'off')); // off | idle | syncing | synced | error
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [gistIdDraft, setGistIdDraft] = useState('');
  const [syncFormError, setSyncFormError] = useState('');
  const [syncConnecting, setSyncConnecting] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const pushTimerRef = useRef(null);
  const skipNextPushRef = useRef(false);
  const isFirstRenderRef = useRef(true);
  const lastRemoteTsRef = useRef(syncConfig?.lastRemoteUpdatedAt || 0);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  useEffect(() => {
    savePages(pages);
  }, [pages]);

  useEffect(() => {
    saveTheme(theme);
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!syncModalOpen) return;
    setNowTs(Date.now());
    const id = setInterval(() => setNowTs(Date.now()), 30000);
    return () => clearInterval(id);
  }, [syncModalOpen]);

  useEffect(() => {
    if (!pages.some((p) => p.id === activePageId)) {
      setActivePageId(pages[0]?.id || null);
    }
  }, [pages, activePageId]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setColorMenuBox(null);
        setColorMenuPageId(null);
        setNoteModalBoxNum(null);
        setSyncModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
      if (pagePressTimerRef.current) clearTimeout(pagePressTimerRef.current);
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    };
  }, []);

  const pullFromCloud = useCallback(async (cfg, silent = true) => {
    if (!cfg?.token || !cfg?.gistId) return;
    setSyncState('syncing');
    try {
      const remote = await pullSyncGist(cfg.token, cfg.gistId);
      const normalized = normalizePages(remote.pages);
      if (normalized && remote.updatedAt > lastRemoteTsRef.current) {
        lastRemoteTsRef.current = remote.updatedAt;
        const nextCfg = { ...cfg, lastRemoteUpdatedAt: remote.updatedAt };
        setSyncConfig(nextCfg);
        saveSyncConfig(nextCfg);
        skipNextPushRef.current = true;
        setPages(normalized);
        setActivePageId((curr) =>
          normalized.some((p) => p.id === curr) ? curr : normalized[0]?.id || null
        );
      }
      setSyncState('synced');
      if (!silent) showSyncStatus('Synced from cloud!');
    } catch (err) {
      setSyncState('error');
      if (!silent) showSyncStatus(err.message || 'Sync error.', true);
    }
  }, []);

  // Auto-pull on load & whenever returning to this tab
  useEffect(() => {
    if (!syncConfig?.token || !syncConfig?.gistId) return;
    pullFromCloud(syncConfig, true);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        pullFromCloud(syncConfig, true);
      }
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [syncConfig?.token, syncConfig?.gistId, pullFromCloud]);

  // Auto-push (debounced) whenever pages change
  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    if (!syncConfig?.token || !syncConfig?.gistId) return;

    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    setSyncState('syncing');
    pushTimerRef.current = setTimeout(async () => {
      try {
        const ts = Date.now();
        await pushSyncGist(syncConfig.token, syncConfig.gistId, pagesRef.current, ts);
        lastRemoteTsRef.current = ts;
        const nextCfg = { ...syncConfig, lastRemoteUpdatedAt: ts };
        setSyncConfig(nextCfg);
        saveSyncConfig(nextCfg);
        setSyncState('synced');
      } catch {
        setSyncState('error');
      }
    }, 1000);
  }, [pages, syncConfig?.token, syncConfig?.gistId]);

  const activePage = pages.find((p) => p.id === activePageId) || null;
  const boxes = activePage ? activePage.boxes : [];

  const updateActivePage = (patch) => {
    if (!activePageId) return;
    setPages((prev) => prev.map((p) => (p.id === activePageId ? { ...p, ...patch } : p)));
  };

  const updateBox = (boxNum, patch) => {
    if (!activePageId) return;
    setPages((prev) =>
      prev.map((p) => {
        if (p.id !== activePageId) return p;
        return {
          ...p,
          boxes: p.boxes.map((b) => (b.num === boxNum ? { ...b, ...patch } : b)),
        };
      })
    );
  };

  // Page CRUD
  const handleAddPage = () => {
    const newPage = createEmptyPage(`Page ${pages.length + 1}`);
    setPages((prev) => [...prev, newPage]);
    setActivePageId(newPage.id);
    setRenamingPageId(newPage.id);
    setRenameDraft(newPage.name);
    setConfirmDeletePageId(null);
    setColorMenuBox(null);
    setNoteModalBoxNum(null);
  };

  const handleSelectPage = (id) => {
    setActivePageId(id);
    setConfirmDeletePageId(null);
    setConfirmResetPage(false);
    setColorMenuBox(null);
    setNoteModalBoxNum(null);
  };

  const handleDuplicatePage = (page) => {
    const copy = createEmptyPage(`${page.name} Copy`);
    copy.startAmount = page.startAmount;
    copy.multiplier = page.multiplier;
    copy.targetBox = page.targetBox;
    copy.showAmounts = page.showAmounts;
    copy.amountView = page.amountView;
    copy.hidePastTarget = page.hidePastTarget;
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === page.id);
      const next = [...prev];
      next.splice(idx === -1 ? next.length : idx + 1, 0, copy);
      return next;
    });
    setActivePageId(copy.id);
    setConfirmResetPage(false);
    setColorMenuBox(null);
    setNoteModalBoxNum(null);
    showSyncStatus('Page duplicated!');
  };

  const handleResetActivePage = () => {
    if (!activePageId) return;
    setPages((prev) =>
      prev.map((p) => (p.id === activePageId ? { ...p, boxes: createEmptyBoxes() } : p))
    );
    setConfirmResetPage(false);
    setColorMenuBox(null);
    setNoteModalBoxNum(null);
    showSyncStatus('Page boxes cleared.');
  };

  const handleMovePage = (pageId, dir) => {
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === pageId);
      const targetIdx = idx + dir;
      if (idx === -1 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      // Keep pinned and unpinned groups intact
      if (Boolean(prev[idx].pinned) !== Boolean(prev[targetIdx].pinned)) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  };

  const handleTogglePinPage = (pageId) => {
    setPages((prev) => {
      const next = prev.map((p) => (p.id === pageId ? { ...p, pinned: !p.pinned } : p));
      return [...next].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
    });
  };

  const startRenamePage = (page) => {
    setRenamingPageId(page.id);
    setRenameDraft(page.name);
    setConfirmDeletePageId(null);
  };

  const commitRenamePage = () => {
    if (!renamingPageId) return;
    const trimmed = renameDraft.trim();
    if (trimmed) {
      setPages((prev) =>
        prev.map((p) => (p.id === renamingPageId ? { ...p, name: trimmed } : p))
      );
    }
    setRenamingPageId(null);
    setRenameDraft('');
  };

  const handleDeletePage = (id) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
    setConfirmDeletePageId(null);
    if (renamingPageId === id) setRenamingPageId(null);
    setColorMenuBox(null);
    setNoteModalBoxNum(null);
  };

  const handlePickPageColor = (id, color) => {
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, color } : p)));
    setColorMenuPageId(null);
  };

  const startPagePress = (pageId, e) => {
    if (e.target.closest('.page-acts, .page-confirm, .page-color-popover, .rename-form')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    didLongPressPageRef.current = false;
    setPressingPageId(pageId);
    if (pagePressTimerRef.current) clearTimeout(pagePressTimerRef.current);
    pagePressTimerRef.current = setTimeout(() => {
      didLongPressPageRef.current = true;
      setPressingPageId(null);
      setColorMenuPageId(pageId);
      setColorMenuBox(null);
      if (navigator.vibrate) {
        try {
          navigator.vibrate(25);
        } catch {
          // Ignore if blocked
        }
      }
    }, LONG_PRESS_MS);
  };

  const cancelPagePress = () => {
    setPressingPageId(null);
    if (pagePressTimerRef.current) {
      clearTimeout(pagePressTimerRef.current);
      pagePressTimerRef.current = null;
    }
  };

  // Long-press handling (works anywhere on the box for mouse & touch)
  const startPress = (boxNum, e) => {
    if (e.target.closest('.tick-btn, .plus-btn, .color-popover')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    didLongPressRef.current = false;
    setPressingBox(boxNum);
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
    pressTimerRef.current = setTimeout(() => {
      didLongPressRef.current = true;
      setPressingBox(null);
      setColorMenuBox(boxNum);
      if (navigator.vibrate) {
        try {
          navigator.vibrate(25);
        } catch {
          // Ignore if blocked
        }
      }
    }, LONG_PRESS_MS);
  };

  const cancelPress = () => {
    setPressingBox(null);
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const handlePickColor = (boxNum, color) => {
    updateBox(boxNum, { color });
    setColorMenuBox(null);
  };

  // Note modal CRUD
  const openNoteModal = (box) => {
    setColorMenuBox(null);
    setNoteModalBoxNum(box.num);
    setNoteDraft(box.note || '');
    setNoteDateDraft(box.date || todayISO());
    setNoteColorDraft(box.color || null);
    setTimeout(() => noteInputRef.current?.focus(), 30);
  };

  const handleSaveNote = (e) => {
    e.preventDefault();
    if (noteModalBoxNum === null) return;
    const trimmed = noteDraft.trim();
    updateBox(noteModalBoxNum, {
      note: trimmed,
      date: trimmed ? noteDateDraft || todayISO() : '',
      color: noteColorDraft,
    });
    setNoteModalBoxNum(null);
  };

  const handleDeleteNote = () => {
    if (noteModalBoxNum === null) return;
    updateBox(noteModalBoxNum, { note: '', date: '' });
    setNoteModalBoxNum(null);
  };

  const openSyncModal = () => {
    setTokenDraft(syncConfig?.token || '');
    setGistIdDraft(syncConfig?.gistId || '');
    setSyncFormError('');
    setCopiedId(false);
    setNowTs(Date.now());
    setSyncModalOpen(true);
  };

  const handleConnectSync = async (e) => {
    e.preventDefault();
    const token = tokenDraft.trim();
    const gistId = gistIdDraft.trim();
    if (!token) {
      setSyncFormError('Paste your GitHub token (with gist permission).');
      return;
    }

    setSyncFormError('');
    setSyncConnecting(true);
    try {
      if (gistId) {
        // Pull existing remote data first so connecting a new device never overwrites it
        const remote = await pullSyncGist(token, gistId);
        const normalized = normalizePages(remote.pages);
        if (!normalized) throw new Error('Invalid data in this Gist.');
        const nextCfg = { token, gistId, lastRemoteUpdatedAt: remote.updatedAt };
        lastRemoteTsRef.current = remote.updatedAt;
        setSyncConfig(nextCfg);
        saveSyncConfig(nextCfg);
        skipNextPushRef.current = true;
        setPages(normalized);
        setActivePageId(normalized[0]?.id || null);
        setSyncState('synced');
        showSyncStatus('Connected & synced!');
      } else {
        // Create a brand new private Gist with current pages
        const created = await createSyncGist(token, pagesRef.current);
        const nextCfg = {
          token,
          gistId: created.gistId,
          lastRemoteUpdatedAt: created.updatedAt,
        };
        lastRemoteTsRef.current = created.updatedAt;
        setSyncConfig(nextCfg);
        saveSyncConfig(nextCfg);
        setGistIdDraft(created.gistId);
        setSyncState('synced');
        showSyncStatus('Private sync created!');
      }
    } catch (err) {
      setSyncFormError(err.message || 'Could not connect.');
      setSyncState('error');
    } finally {
      setSyncConnecting(false);
    }
  };

  const handleDisconnectSync = () => {
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    setSyncConfig(null);
    saveSyncConfig(null);
    setSyncState('off');
    setTokenDraft('');
    setGistIdDraft('');
    setSyncFormError('');
    setSyncModalOpen(false);
    showSyncStatus('Auto-sync turned off.');
  };

  const handleCopyGistId = async () => {
    const id = syncConfig?.gistId || gistIdDraft;
    if (!id) return;
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const showSyncStatus = (text, isError = false) => {
    setSyncMsg({ text, isError });
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => setSyncMsg(null), 2800);
  };

  const handleExport = () => {
    const payload = {
      app: 'StepGrid',
      exportedAt: new Date().toISOString(),
      pages,
    };
    downloadFile(
      `stepgrid-backup-${todayISO()}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    showSyncStatus('Backup exported!');
  };

  const handleImportFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const rawPages = Array.isArray(parsed) ? parsed : parsed?.pages;
        const normalized = normalizePages(rawPages);
        if (!normalized || normalized.length === 0) {
          throw new Error('Invalid backup');
        }
        setPages(normalized);
        setActivePageId(normalized[0].id);
        setColorMenuBox(null);
        setColorMenuPageId(null);
        setNoteModalBoxNum(null);
        showSyncStatus(`Imported ${normalized.length} page${normalized.length === 1 ? '' : 's'}!`);
      } catch {
        showSyncStatus('Invalid backup file.', true);
      }
    };
    reader.readAsText(file);
  };

  // Summary counts for active page
  const tickedCount = boxes.filter((b) => b.ticked).length;
  const greenCount = boxes.filter((b) => b.color === 'green').length;
  const yellowCount = boxes.filter((b) => b.color === 'yellow').length;
  const redCount = boxes.filter((b) => b.color === 'red').length;

  // Compounding amount calculation for all 25 boxes
  const startNum = Number(activePage?.startAmount);
  const multNum = Number(activePage?.multiplier);
  const hasCalc =
    Boolean(activePage?.startAmount) &&
    Boolean(activePage?.multiplier) &&
    Number.isFinite(startNum) &&
    startNum > 0 &&
    Number.isFinite(multNum) &&
    multNum > 0;

  const boxAmounts = boxes.map((b) => {
    if (!hasCalc) return null;
    const bet = startNum * Math.pow(multNum, b.num - 1);
    const target = bet * multNum;
    return { bet, target, profit: target - bet };
  });

  const rawTarget = parseInt(activePage?.targetBox, 10);
  const targetBoxNum =
    Number.isFinite(rawTarget) && rawTarget >= 1 && rawTarget <= 25 ? rawTarget : null;
  const summaryBoxNum = targetBoxNum || 25;
  const finalTarget = hasCalc ? boxAmounts[summaryBoxNum - 1]?.target : null;
  const targetReached =
    targetBoxNum !== null && Boolean(boxes[targetBoxNum - 1]?.ticked);

  const nextUntickedBox =
    boxes.find((b) => b.num <= summaryBoxNum && !b.ticked)?.num || null;

  const visibleBoxes =
    targetBoxNum !== null && activePage?.hidePastTarget
      ? boxes.filter((b) => b.num <= targetBoxNum)
      : boxes;

  const activeNoteBox =
    noteModalBoxNum !== null ? boxes.find((b) => b.num === noteModalBoxNum) : null;

  return (
    <div
      className="layout"
      onClick={() => {
        if (didLongPressRef.current) {
          didLongPressRef.current = false;
          return;
        }
        if (didLongPressPageRef.current) {
          didLongPressPageRef.current = false;
          return;
        }
        if (colorMenuBox !== null) setColorMenuBox(null);
        if (colorMenuPageId !== null) setColorMenuPageId(null);
      }}
    >
      {/* Left Sidebar — Pages */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="logo">
            <span className="logo-box green" />
            <span className="logo-box yellow" />
            <span className="logo-box red" />
          </div>
          <h1>hlo</h1>
          <button
            type="button"
            className="theme-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>

        <button type="button" className="btn-new-page" onClick={handleAddPage}>
          + New Page
        </button>

        <div className="sidebar-label">Pages</div>

        <nav className="page-list" aria-label="Pages">
          {pages.length === 0 ? (
            <p className="sidebar-empty">No pages yet.</p>
          ) : (
            pages.map((page, pageIdx) => {
              const isActive = page.id === activePageId;
              const isRenaming = renamingPageId === page.id;
              const isConfirmingDel = confirmDeletePageId === page.id;
              const showPageColorMenu = colorMenuPageId === page.id;
              const isPressingPage = pressingPageId === page.id;
              const doneCount = page.boxes.filter((b) => b.ticked).length;
              const canMoveUp =
                pageIdx > 0 && Boolean(pages[pageIdx - 1]?.pinned) === Boolean(page.pinned);
              const canMoveDown =
                pageIdx < pages.length - 1 &&
                Boolean(pages[pageIdx + 1]?.pinned) === Boolean(page.pinned);
              const pageRawTarget = parseInt(page.targetBox, 10);
              const pageGoal =
                Number.isFinite(pageRawTarget) && pageRawTarget >= 1 && pageRawTarget <= 25
                  ? pageRawTarget
                  : 25;
              const pageTargetReached =
                pageGoal < 25 || (Number.isFinite(pageRawTarget) && pageRawTarget === 25)
                  ? Boolean(page.boxes[pageGoal - 1]?.ticked)
                  : false;

              return (
                <div
                  key={page.id}
                  className={`page-item ${isActive ? 'active' : ''} ${page.color ? `page-${page.color}` : ''} ${page.pinned ? 'is-pinned' : ''} ${isPressingPage ? 'pressing' : ''}`}
                  onPointerDown={(e) => startPagePress(page.id, e)}
                  onPointerUp={cancelPagePress}
                  onPointerLeave={cancelPagePress}
                  onPointerCancel={cancelPagePress}
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {isRenaming ? (
                    <form
                      className="rename-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        commitRenamePage();
                      }}
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={commitRenamePage}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setRenamingPageId(null);
                            setRenameDraft('');
                          }
                        }}
                        autoFocus
                      />
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="page-select-btn"
                        onClick={() => {
                          if (didLongPressPageRef.current) return;
                          handleSelectPage(page.id);
                        }}
                        onDoubleClick={() => startRenamePage(page)}
                        title="Hold to mark green/red · Double-click to rename"
                      >
                        <span className="page-name">
                          {page.pinned && <span className="pin-mark" title="Pinned">•</span>}
                          {page.name}
                        </span>
                        <span
                          className={`page-count mono ${pageTargetReached ? 'reached' : ''}`}
                        >
                          {doneCount}/{pageGoal}
                        </span>
                      </button>

                      {isConfirmingDel ? (
                        <div className="page-confirm">
                          <button
                            type="button"
                            className="mini-act danger"
                            onClick={() => handleDeletePage(page.id)}
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            className="mini-act"
                            onClick={() => setConfirmDeletePageId(null)}
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <div className="page-acts">
                          <button
                            type="button"
                            className={`mini-act ${page.pinned ? 'pinned' : ''}`}
                            onClick={() => handleTogglePinPage(page.id)}
                            title={page.pinned ? 'Unpin page' : 'Pin page to top'}
                            aria-label={page.pinned ? `Unpin ${page.name}` : `Pin ${page.name}`}
                          >
                            {page.pinned ? '★' : '☆'}
                          </button>
                          <button
                            type="button"
                            className="mini-act"
                            onClick={() => handleMovePage(page.id, -1)}
                            disabled={!canMoveUp}
                            title="Move up"
                            aria-label={`Move ${page.name} up`}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="mini-act"
                            onClick={() => handleMovePage(page.id, 1)}
                            disabled={!canMoveDown}
                            title="Move down"
                            aria-label={`Move ${page.name} down`}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="mini-act"
                            onClick={() => startRenamePage(page)}
                            title="Rename page"
                            aria-label={`Rename ${page.name}`}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="mini-act danger"
                            onClick={() => setConfirmDeletePageId(page.id)}
                            title="Delete page"
                            aria-label={`Delete ${page.name}`}
                          >
                            ×
                          </button>
                        </div>
                      )}

                      {showPageColorMenu && (
                        <div
                          className="page-color-popover"
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => e.stopPropagation()}
                          role="menu"
                          aria-label={`Choose color for ${page.name}`}
                        >
                          <button
                            type="button"
                            className="cp-dot-sm green"
                            onClick={() => handlePickPageColor(page.id, 'green')}
                            title="Mark green"
                            aria-label="Mark page green"
                          />
                          <button
                            type="button"
                            className="cp-dot-sm red"
                            onClick={() => handlePickPageColor(page.id, 'red')}
                            title="Mark red"
                            aria-label="Mark page red"
                          />
                          {page.color && (
                            <button
                              type="button"
                              className="cp-clear-sm"
                              onClick={() => handlePickPageColor(page.id, null)}
                              title="Clear color"
                              aria-label="Clear page color"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })
          )}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className={`auto-sync-btn status-${syncState}`}
            onClick={openSyncModal}
            title="Auto-sync pages across devices using a private GitHub Gist"
          >
            <span className="sync-dot" />
            <span>
              {syncState === 'syncing'
                ? 'Syncing...'
                : syncState === 'synced'
                  ? 'Auto-Synced'
                  : syncState === 'error'
                    ? 'Sync Error'
                    : 'Set Up Auto-Sync'}
            </span>
          </button>

          <div className="sync-row">
            <button
              type="button"
              className="sync-btn"
              onClick={handleExport}
              title="Download backup JSON to move data to another device"
            >
              Export
            </button>
            <button
              type="button"
              className="sync-btn"
              onClick={() => importInputRef.current?.click()}
              title="Load a previously exported JSON backup"
            >
              Import
            </button>
          </div>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={handleImportFile}
          />
          {syncMsg && (
            <p className={`sync-msg ${syncMsg.isError ? 'error' : ''}`}>{syncMsg.text}</p>
          )}
        </div>
      </aside>

      {/* Right Side — 25 Boxes (1 to 25) */}
      <main className="main">
        {!activePage ? (
          <div className="empty-state">
            <p>Create a page on the left to start tracking your 25 boxes.</p>
            <button type="button" className="btn-primary" onClick={handleAddPage}>
              + New Page
            </button>
          </div>
        ) : (
          <>
            <header className="top-bar">
              <div className="title-wrap">
                <h2>{activePage.name}</h2>
                <div className="header-actions">
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => startRenamePage(activePage)}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => handleDuplicatePage(activePage)}
                    title="Copy amount, multiplier, and target into a new blank page"
                  >
                    Duplicate
                  </button>
                  {confirmResetPage ? (
                    <span className="reset-confirm">
                      Reset?
                      <button
                        type="button"
                        className="btn-text danger"
                        onClick={handleResetActivePage}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        className="btn-text"
                        onClick={() => setConfirmResetPage(false)}
                      >
                        No
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-text"
                      onClick={() => setConfirmResetPage(true)}
                      title="Clear ticks, colors, and notes on this page"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="stats-bar">
                <span className={`stat-chip mono ${targetReached ? 'reached' : ''}`}>
                  ✓ <b>{tickedCount}</b>/{summaryBoxNum}
                </span>
                <span className="stat-chip green mono">{greenCount}</span>
                <span className="stat-chip yellow mono">{yellowCount}</span>
                <span className="stat-chip red mono">{redCount}</span>
              </div>
            </header>

            {/* Multiplier Bar above boxes */}
            <div className="mult-bar">
              <label className="mult-field">
                <span>Start Amount</span>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={activePage.startAmount}
                  onChange={(e) => updateActivePage({ startAmount: e.target.value })}
                  placeholder="e.g. 1000"
                />
              </label>

              <div className="mult-field">
                <span>Multiplier (×)</span>
                <div className="mult-input-group">
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={activePage.multiplier}
                    onChange={(e) => updateActivePage({ multiplier: e.target.value })}
                    placeholder="e.g. 1.3"
                  />
                  <div className="mult-chips">
                    {QUICK_MULTS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`mult-chip ${Number(activePage.multiplier) === Number(m) && activePage.multiplier !== '' ? 'active' : ''}`}
                        onClick={() => updateActivePage({ multiplier: m })}
                      >
                        {m}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="mult-field">
                <span>Target Box</span>
                <input
                  type="number"
                  min="1"
                  max="25"
                  step="1"
                  value={activePage.targetBox}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === '') {
                      updateActivePage({ targetBox: '' });
                      return;
                    }
                    const n = parseInt(v, 10);
                    if (Number.isFinite(n)) {
                      updateActivePage({ targetBox: String(Math.min(25, Math.max(1, n))) });
                    }
                  }}
                  placeholder="1–25"
                  className="target-input"
                />
              </label>

              <button
                type="button"
                className={`toggle-amt-btn ${activePage.showAmounts ? 'active' : ''}`}
                onClick={() => updateActivePage({ showAmounts: !activePage.showAmounts })}
                aria-pressed={activePage.showAmounts}
                title="Show or hide multiplier amounts inside boxes"
              >
                {activePage.showAmounts ? 'Hide Amounts' : 'Show Amounts'}
              </button>

              {activePage.showAmounts && (
                <button
                  type="button"
                  className={`toggle-amt-btn ${activePage.amountView === 'profit' ? 'active-profit' : ''}`}
                  onClick={() =>
                    updateActivePage({
                      amountView: activePage.amountView === 'profit' ? 'target' : 'profit',
                    })
                  }
                  aria-pressed={activePage.amountView === 'profit'}
                  title="Switch between total target amount and profit-only per box"
                >
                  {activePage.amountView === 'profit' ? 'Show Target' : 'Profit Only'}
                </button>
              )}

              {targetBoxNum !== null && targetBoxNum < 25 && (
                <button
                  type="button"
                  className={`toggle-amt-btn ${activePage.hidePastTarget ? 'active-target' : ''}`}
                  onClick={() => updateActivePage({ hidePastTarget: !activePage.hidePastTarget })}
                  aria-pressed={activePage.hidePastTarget}
                  title="Show or hide boxes after your target box"
                >
                  {activePage.hidePastTarget ? 'Show All 25' : `Hide After ${targetBoxNum}`}
                </button>
              )}

              {(hasCalc || targetBoxNum !== null) && (
                <div className={`mult-summary ${targetReached ? 'reached' : ''}`}>
                  <span>
                    {targetReached
                      ? `Box ${targetBoxNum} Reached`
                      : `Box ${summaryBoxNum} Target`}
                  </span>
                  {hasCalc ? (
                    <strong className="mono">{formatAmount(finalTarget)}</strong>
                  ) : (
                    <strong className="mono">#{summaryBoxNum}</strong>
                  )}
                </div>
              )}
            </div>

            <p className="hint">
              Click <strong>✓</strong> to tick &nbsp;·&nbsp; <strong>Long-press</strong> any box to mark{' '}
              <span className="txt-green">Green</span>, <span className="txt-yellow">Yellow</span>, or{' '}
              <span className="txt-red">Red</span> &nbsp;·&nbsp; Click <strong>+</strong> to add or edit note
            </p>

            <div className="boxes-grid">
              {visibleBoxes.map((box) => {
                const hasNote = Boolean(box.note && box.note.trim());
                const showColorMenu = colorMenuBox === box.num;
                const isPressing = pressingBox === box.num;
                const amt = boxAmounts[box.num - 1];
                const isTarget = targetBoxNum === box.num;
                const isPastTarget = targetBoxNum !== null && box.num > targetBoxNum;
                const isNext = nextUntickedBox === box.num;

                return (
                  <div
                    key={box.num}
                    className={`box-card ${box.color ? `color-${box.color}` : ''} ${box.ticked ? 'ticked' : ''} ${isTarget ? 'is-target' : ''} ${isNext ? 'is-next' : ''} ${isPastTarget ? 'past-target' : ''} ${isPressing ? 'pressing' : ''}`}
                    onPointerDown={(e) => startPress(box.num, e)}
                    onPointerUp={cancelPress}
                    onPointerLeave={cancelPress}
                    onPointerCancel={cancelPress}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    {/* Top Row: Number, badges & Tick */}
                    <div className="box-top">
                      <div className="box-num-wrap">
                        <span className="box-num mono">{box.num}</span>
                        {isTarget && <span className="target-badge">TARGET</span>}
                        {!isTarget && isNext && <span className="next-badge">NEXT</span>}
                      </div>

                      <button
                        type="button"
                        className={`tick-btn ${box.ticked ? 'active' : ''}`}
                        onClick={() => updateBox(box.num, { ticked: !box.ticked })}
                        title={box.ticked ? 'Untick box' : 'Tick box'}
                        aria-label={`Tick box ${box.num}`}
                        aria-pressed={box.ticked}
                      >
                        ✓
                      </button>
                    </div>

                    {/* Center: Amount + Note preview */}
                    <div
                      className={`box-note-preview ${hasNote ? 'has-note' : ''}`}
                      onClick={(e) => {
                        if (didLongPressRef.current) return;
                        if (hasNote) {
                          e.stopPropagation();
                          openNoteModal(box);
                        }
                      }}
                      title={
                        amt
                          ? `Stake: ${formatAmount(amt.bet)} · Profit: ${amt.profit >= 0 ? '+' : ''}${formatAmount(amt.profit)} · Target: ${formatAmount(amt.target)}`
                          : hasNote
                            ? 'Click to view/edit note · Long-press for color'
                            : 'Long-press for color'
                      }
                    >
                      {amt && activePage.showAmounts && (
                        <div className="box-amount mono">
                          {activePage.amountView === 'profit' ? (
                            <>
                              <span
                                className={`amt-target ${amt.profit >= 0 ? 'amt-profit' : 'amt-loss'}`}
                              >
                                {amt.profit >= 0 ? '+' : ''}
                                {formatAmount(amt.profit)}
                              </span>
                              <span className="amt-bet">target {formatAmount(amt.target)}</span>
                            </>
                          ) : (
                            <>
                              <span className="amt-target">{formatAmount(amt.target)}</span>
                              <span className="amt-bet">from {formatAmount(amt.bet)}</span>
                            </>
                          )}
                        </div>
                      )}
                      {hasNote ? (
                        <>
                          <span className="note-text">{box.note}</span>
                          {box.date && (
                            <span className="note-date mono">{formatShortDate(box.date)}</span>
                          )}
                        </>
                      ) : null}
                    </div>

                    {/* Bottom Right: Small + button */}
                    <div className="box-bottom">
                      <button
                        type="button"
                        className={`plus-btn ${hasNote ? 'edit' : ''}`}
                        onClick={() => openNoteModal(box)}
                        title={hasNote ? 'Edit note' : 'Add note'}
                        aria-label={hasNote ? `Edit note for box ${box.num}` : `Add note for box ${box.num}`}
                      >
                        {hasNote ? '✎' : '+'}
                      </button>
                    </div>

                    {/* Long-Press Color Menu */}
                    {showColorMenu && (
                      <div
                        className="color-popover"
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                        role="menu"
                        aria-label={`Choose color for box ${box.num}`}
                      >
                        <button
                          type="button"
                          className="cp-dot green"
                          onClick={() => handlePickColor(box.num, 'green')}
                          title="Green"
                          aria-label="Mark Green"
                        />
                        <button
                          type="button"
                          className="cp-dot yellow"
                          onClick={() => handlePickColor(box.num, 'yellow')}
                          title="Yellow"
                          aria-label="Mark Yellow"
                        />
                        <button
                          type="button"
                          className="cp-dot red"
                          onClick={() => handlePickColor(box.num, 'red')}
                          title="Red"
                          aria-label="Mark Red"
                        />
                        {box.color && (
                          <button
                            type="button"
                            className="cp-clear"
                            onClick={() => handlePickColor(box.num, null)}
                            title="Clear color"
                            aria-label="Clear color"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>

      {/* Add / Edit Note Modal */}
      {activeNoteBox && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="noteModalTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNoteModalBoxNum(null);
          }}
        >
          <form className="modal" onSubmit={handleSaveNote}>
            <div className="modal-header">
              <h3 id="noteModalTitle">
                {activePage?.name} — Box #{activeNoteBox.num}
              </h3>
              <button
                type="button"
                className="modal-close"
                onClick={() => setNoteModalBoxNum(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="modal-body">
              <label className="field">
                <span>Note</span>
                <textarea
                  ref={noteInputRef}
                  rows="4"
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Write your note, multiplier, or stake details..."
                />
              </label>

              <div className="modal-row">
                <label className="field">
                  <span>Date</span>
                  <input
                    type="date"
                    value={noteDateDraft}
                    onChange={(e) => setNoteDateDraft(e.target.value)}
                  />
                </label>

                <div className="field">
                  <span>Color</span>
                  <div className="modal-colors">
                    {['green', 'yellow', 'red'].map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`mc-btn ${c} ${noteColorDraft === c ? 'active' : ''}`}
                        onClick={() => setNoteColorDraft(noteColorDraft === c ? null : c)}
                        title={c[0].toUpperCase() + c.slice(1)}
                        aria-label={`Set ${c}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="modal-footer">
              {activeNoteBox.note ? (
                <button type="button" className="btn-delete" onClick={handleDeleteNote}>
                  Delete Note
                </button>
              ) : (
                <span />
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setNoteModalBoxNum(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary">
                  Save
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Auto-Sync Setup Modal */}
      {syncModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="syncModalTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSyncModalOpen(false);
          }}
        >
          <form className="modal" onSubmit={handleConnectSync}>
            <div className="modal-header">
              <h3 id="syncModalTitle">Auto-Sync (Private GitHub Gist)</h3>
              <button
                type="button"
                className="modal-close"
                onClick={() => setSyncModalOpen(false)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="modal-body">
              <p className="sync-help">
                Changes auto-save online and auto-load whenever you open StepGrid on another device.
                Your token stays only on this device.
              </p>

              <label className="field">
                <span>
                  GitHub Token (<code>gist</code> scope){' '}
                  <a
                    href="https://github.com/settings/tokens/new?description=StepGrid+Sync&scopes=gist"
                    target="_blank"
                    rel="noreferrer"
                    className="sync-link"
                  >
                    Create token →
                  </a>
                </span>
                <input
                  type="password"
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  placeholder="ghp_..."
                  autoComplete="off"
                />
              </label>

              <label className="field">
                <span>Sync Code (Gist ID) — leave blank on your first device</span>
                <div className="sync-id-row">
                  <input
                    type="text"
                    value={gistIdDraft}
                    onChange={(e) => setGistIdDraft(e.target.value)}
                    placeholder="Auto-created if empty"
                  />
                  {(syncConfig?.gistId || gistIdDraft) && (
                    <button type="button" className="btn-ghost btn-copy" onClick={handleCopyGistId}>
                      {copiedId ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
              </label>

              {syncConfig?.gistId && (
                <div className="sync-connected-box">
                  <p className="sync-connected-note">
                    Last synced:{' '}
                    <strong className="mono">
                      {formatLastSynced(syncConfig.lastRemoteUpdatedAt, nowTs)}
                    </strong>
                  </p>
                  <p className="sync-help" style={{ fontSize: '0.75rem' }}>
                    To link your phone or other PC, paste the same <strong>Token</strong> and{' '}
                    <strong>Sync Code</strong> there.
                  </p>
                </div>
              )}

              {syncFormError && <p className="sync-error">{syncFormError}</p>}
            </div>

            <div className="modal-footer">
              {syncConfig ? (
                <button type="button" className="btn-delete" onClick={handleDisconnectSync}>
                  Disconnect
                </button>
              ) : (
                <span />
              )}
              <div className="modal-actions">
                {syncConfig && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => pullFromCloud(syncConfig, false)}
                  >
                    Sync Now
                  </button>
                )}
                <button type="submit" className="btn-primary" disabled={syncConnecting}>
                  {syncConnecting
                    ? 'Connecting...'
                    : syncConfig
                      ? 'Save'
                      : 'Connect & Sync'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
