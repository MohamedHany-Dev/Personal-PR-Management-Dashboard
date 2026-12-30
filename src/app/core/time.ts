const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

/** How long something has existed, such as "17 d". Calendar time, weekends included. */
export function formatAge(since: string, now: number): string {
  const age = now - Date.parse(since);
  if (age < MINUTE) return '<1 min';
  if (age < HOUR) return `${Math.floor(age / MINUTE)} min`;
  if (age < DAY) return `${Math.floor(age / HOUR)} h`;
  return `${Math.floor(age / DAY)} d`;
}

/** How long something took, such as "2d 3h". Calendar time, weekends included. */
export function formatDuration(length: number): string {
  if (length < MINUTE) return '<1m';
  const minutes = Math.round(length / MINUTE);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(length / HOUR);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days >= 10) return `${Math.round(hours / 24)}d`;
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

/** A past or future moment, such as "3 hours ago" or "in 2 days". */
export function formatRelative(at: string, now: number): string {
  const distance = Date.parse(at) - now;
  const size = Math.abs(distance);
  if (size < MINUTE) return 'just now';
  const [unit, length]: [Intl.RelativeTimeFormatUnit, number] =
    size < HOUR ? ['minute', MINUTE] : size < DAY ? ['hour', HOUR] : ['day', DAY];
  return relative.format(Math.sign(distance) * Math.floor(size / length), unit);
}

/** Date and time in the user's own time zone. */
export function formatDateTime(at: string): string {
  return absolute.format(new Date(at));
}

/** Day and month in the user's own time zone. */
export function formatDay(at: string): string {
  return day.format(new Date(at));
}

/** The value a date-and-time field expects, in the user's own time zone. */
export function toLocalInput(at: string): string {
  const date = new Date(at);
  return new Date(date.getTime() - date.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
}

/** Nine in the morning, some days from now. */
export function morningIn(days: number, now: number): string {
  const today = new Date(now);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, 9).toISOString();
}

/** Nine in the morning on the first Monday after today. */
export function nextMonday(now: number): string {
  return morningIn((8 - new Date(now).getDay()) % 7 || 7, now);
}
