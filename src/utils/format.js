export function uid() {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `bet_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function offsetDateISO(daysDelta) {
  const d = new Date();
  d.setDate(d.getDate() + daysDelta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toISODate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function formatDisplayDate(iso) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatShortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

export function formatMoney(val, currency = '₹', showSign = false) {
  const num = Number(val) || 0;
  const formatted = Math.abs(num).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = num < 0 ? '-' : showSign && num > 0 ? '+' : '';
  return `${sign}${currency}${formatted}`;
}

export function formatMult(val) {
  const num = Number(val) || 0;
  const rounded = Math.round(num * 1000) / 1000;
  return `${Number.isInteger(rounded) ? rounded.toFixed(1) : rounded.toFixed(2)}×`;
}

export function normalizeMultKey(val) {
  return (Math.round((Number(val) || 0) * 100) / 100).toFixed(2);
}

export function calcPotentialReturn(bet) {
  return (Number(bet.stake) || 0) * (Number(bet.multiplier) || 0);
}

export function calcPotentialProfit(bet) {
  return calcPotentialReturn(bet) - (Number(bet.stake) || 0);
}

export function calcRealizedPnl(bet) {
  if (bet.status === 'green') return calcPotentialProfit(bet);
  if (bet.status === 'red') return -(Number(bet.stake) || 0);
  return 0;
}

export function statusLabel(status) {
  if (status === 'green') return 'Green (Win)';
  if (status === 'red') return 'Red (Loss)';
  return 'Yellow (Pending)';
}

export function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function csvSafe(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function exportBetsCSV(bets) {
  const headers = [
    'Date',
    'Title',
    'Group',
    'Stake',
    'Multiplier',
    'Status Box',
    'Target Return',
    'Realized P&L',
    'Note',
  ];
  const lines = [headers.map(csvSafe).join(',')];
  const sorted = [...bets].sort((a, b) => a.date.localeCompare(b.date));
  for (const b of sorted) {
    lines.push(
      [
        b.date,
        b.title,
        b.group || '',
        Number(b.stake).toFixed(2),
        Number(b.multiplier).toFixed(2),
        statusLabel(b.status),
        calcPotentialReturn(b).toFixed(2),
        calcRealizedPnl(b).toFixed(2),
        b.note || '',
      ]
        .map(csvSafe)
        .join(',')
    );
  }
  downloadFile(
    `trade-compounding-${todayISO()}.csv`,
    lines.join('\r\n'),
    'text/csv;charset=utf-8;'
  );
}

export function exportBetsJSON(bets, settings) {
  const payload = {
    app: 'Trade Compounding',
    exportedAt: new Date().toISOString(),
    settings,
    bets,
  };
  downloadFile(
    `trade-compounding-backup-${todayISO()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
}
