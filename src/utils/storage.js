const PAGES_KEY = 'trade_compounding_boxes_pages_v1';

export function createEmptyBoxes() {
  return Array.from({ length: 25 }, (_, i) => ({
    num: i + 1,
    ticked: false,
    color: null, // null | 'green' | 'yellow' | 'red'
    note: '',
    date: '',
  }));
}

export function createEmptyPage(name = 'Page 1') {
  return {
    id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    color: null, // null | 'green' | 'red'
    pinned: false,
    startAmount: '',
    multiplier: '',
    targetBox: '',
    showAmounts: true,
    amountView: 'target', // 'target' | 'profit'
    hidePastTarget: false,
    boxes: createEmptyBoxes(),
    createdAt: Date.now(),
  };
}

function normalizeBoxes(boxes) {
  const map = new Map();
  if (Array.isArray(boxes)) {
    for (const b of boxes) {
      if (b && Number(b.num) >= 1 && Number(b.num) <= 25) {
        map.set(Number(b.num), {
          num: Number(b.num),
          ticked: Boolean(b.ticked),
          color: ['green', 'yellow', 'red'].includes(b.color) ? b.color : null,
          note: String(b.note || ''),
          date: String(b.date || ''),
        });
      }
    }
  }
  return Array.from({ length: 25 }, (_, i) => {
    const num = i + 1;
    return (
      map.get(num) || {
        num,
        ticked: false,
        color: null,
        note: '',
        date: '',
      }
    );
  });
}

export function normalizePages(parsed) {
  if (!Array.isArray(parsed)) return null;
  return parsed.map((p) => ({
    id: p?.id || `page_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: String(p?.name || 'Page'),
    color: ['green', 'red'].includes(p?.color) ? p.color : null,
    pinned: Boolean(p?.pinned),
    startAmount:
      p?.startAmount !== undefined && p?.startAmount !== null ? String(p.startAmount) : '',
    multiplier:
      p?.multiplier !== undefined && p?.multiplier !== null ? String(p.multiplier) : '',
    targetBox:
      p?.targetBox !== undefined && p?.targetBox !== null ? String(p.targetBox) : '',
    showAmounts: p?.showAmounts !== undefined ? Boolean(p.showAmounts) : true,
    amountView: p?.amountView === 'profit' ? 'profit' : 'target',
    hidePastTarget: Boolean(p?.hidePastTarget),
    boxes: normalizeBoxes(p?.boxes),
    createdAt: Number(p?.createdAt) || Date.now(),
  }));
}

export function loadPages() {
  try {
    const raw = localStorage.getItem(PAGES_KEY);
    if (raw) {
      const normalized = normalizePages(JSON.parse(raw));
      if (normalized) return normalized;
    }
  } catch {
    // Fallback to clean empty page
  }
  return [createEmptyPage('Page 1')];
}

const THEME_KEY = 'stepgrid_theme_v1';

export function loadTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_KEY, theme === 'light' ? 'light' : 'dark');
  } catch {
    // Ignore storage errors
  }
}

export function savePages(pages) {
  try {
    localStorage.setItem(PAGES_KEY, JSON.stringify(pages));
    return true;
  } catch {
    return false;
  }
}
