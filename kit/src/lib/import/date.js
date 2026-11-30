// Exports without an offset record the author's wall clock. Interpret them in the
// importing device's timezone and reject civil dates normalized away by Date.
export function parseImportDate(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', offset] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  const h = Number(hour), min = Number(minute), s = Number(second);
  const clock = new Date(0);
  clock.setUTCFullYear(y, m - 1, d);
  clock.setUTCHours(h, min, s, Number(fraction.padEnd(3, '0').slice(0, 3)));
  if (!y || clock.getUTCFullYear() !== y || clock.getUTCMonth() !== m - 1 || clock.getUTCDate() !== d ||
      h > 23 || min > 59 || s > 59) return null;
  if (offset && offset.toUpperCase() !== 'Z') {
    const hours = Number(offset.slice(1, 3)), minutes = Number(offset.slice(-2));
    if (hours > 23 || minutes > 59) return null;
    clock.setUTCMinutes(clock.getUTCMinutes() - (offset[0] === '+' ? 1 : -1) * (hours * 60 + minutes));
  }
  if (!offset) {
    // Construct directly at the desired local hour (including nights with a DST transition).
    const local = new Date(year + '-' + month + '-' + day + 'T' + hour + ':' + minute + ':' + second + '.' + fraction.padEnd(3, '0').slice(0, 3));
    if (!Number.isFinite(local.getTime()) || local.getFullYear() !== y || local.getMonth() !== m - 1 || local.getDate() !== d ||
        local.getHours() !== h || local.getMinutes() !== min || local.getSeconds() !== s) return null;
    clock.setTime(local.getTime());
  }
  if (clock.getUTCFullYear() < 1 || clock.getUTCFullYear() > 9999) return null;
  const iso = clock.toISOString();
  // The import API reserves Go's zero time for a missing timestamp.
  return iso === '0001-01-01T00:00:00.000Z' ? null : { iso, local: !offset };
}
