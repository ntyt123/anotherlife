// 统一的成年资格判断。显式年龄和生日任一显示未成年，都不能由另一项覆盖。
export const ADULT_AGE = 18;
export function adultDate(value) {
  const m = String(value ?? '').match(/(\d{1,4})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})/);
  if (!m) return null;
  const [y, month, day] = m.slice(1).map(Number), check = new Date(0);
  check.setUTCFullYear(y, month - 1, day);
  return check.getUTCFullYear() === y && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? [y, month, day] : null;
}
export function isAdult(actor, date, referenceDate = date) {
  const raw = String(actor?.年龄 ?? '').trim(), match = raw.match(/^(\d+(?:\.\d+)?)\s*(?:周?岁)?$/u);
  const age = match ? Number(match[1]) : null;
  if (raw && (age === null || !Number.isFinite(age) || age < ADULT_AGE)) return false;
  const birth = adultDate(actor?.生日), now = adultDate(date), ref = adultDate(referenceDate);
  if (birth && now) {
    const years = d => d[0] - birth[0] - (d[1] < birth[1] || d[1] === birth[1] && d[2] < birth[2] ? 1 : 0);
    return years(now) >= ADULT_AGE && (!ref || years(ref) >= ADULT_AGE);
  }
  // 只给到年份时按最晚生日估计；恰好临界且日期不全时不能认证。
  const by = String(actor?.生日 || '').match(/^(\d{4})/), year = String(date || '').match(/^(\d{4})/);
  if (by && year && Number(year[1]) - Number(by[1]) <= ADULT_AGE) return false;
  if (age === null) return false;
  if (date === referenceDate || (now && ref && now.join('/') === ref.join('/'))) return true;
  // 仅有当前年龄时，对历史日期保守核对。
  return !!(now && ref && now[0] <= ref[0] && age - (ref[0] - now[0]) - 1 >= ADULT_AGE);
}
export function adultScentActor(actor, date) {
  const sex = String(actor?.性别 || '');
  return sex.includes('女') && !sex.includes('男') && isAdult(actor, date);
}
