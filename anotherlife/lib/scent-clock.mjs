// 三处气味计时只消费同一有效步长；世界时钟与其他系统仍保留原始跨度。
export const SCENT_MAX_STEP_HOURS = 24;
export function scentStepHours(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const hours = Number(value);
  return Number.isFinite(hours) && hours > 0 ? Math.min(hours, SCENT_MAX_STEP_HOURS) : 0;
}
export { adultScentActor as isAdultScentActor } from './adulthood.mjs';

// 世界游标精确到分钟，旧档一位小数小时可无损折算。沿用小时字段兼容历史回退。
export function advanceWearHours(previous, step) {
  return Math.min(160, (Math.round(previous * 60) + Math.round(step * 60)) / 60);
}
// 用累计值的差计算本步增量，保留既有初值和一位小数精度，短步不重复舍入。
export function advanceStrength(before, hours, step, rate) {
  const units = h => Math.round(Math.round(h * 60) * rate / 6);
  return Math.min(100, (Math.round(before * 10) + units(hours + step) - units(hours)) / 10);
}
export function humanSockHours(hours) {
  const minutes = Math.round(Number(hours) * 60);
  if (!(minutes > 0) || !Number.isFinite(minutes)) return '刚换上';
  const d = Math.floor(minutes / 1440), h = Math.floor(minutes % 1440 / 60), m = minutes % 60;
  return [d && d+' 天', h && h+' 小时', m && m+' 分钟'].filter(Boolean).join(' ');
}
