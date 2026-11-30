const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

export function formatDate(iso: string) {
  return dateFmt.format(new Date(iso));
}

export function formatMonth(iso: string) {
  return monthFmt.format(new Date(iso));
}

/** "just now", "12 min ago", "3 h ago", "Yesterday 21:14", "4 Mar 2026". */
export function relativeTime(iso: string, now = new Date()) {
  const d = new Date(iso);
  const diff = (now.getTime() - d.getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400 && d.getDate() === now.getDate()) return `${Math.floor(diff / 3600)} h ago`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${timeFmt.format(d)}`;
  if (diff < 86400 * 6) return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${timeFmt.format(d)}`;
  return formatDate(iso);
}

/** Spotify release dates may be "2019", "2019-03" or "2019-03-14". */
export function releaseYear(date: string) {
  return date.slice(0, 4);
}
