// 三处气味计时只消费同一有效步长；世界时钟与其他系统仍保留原始跨度。
export const SCENT_MAX_STEP_HOURS = 24;
export function scentStepHours(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return 0;
  const hours = Number(value);
  return Number.isFinite(hours) && hours > 0 ? Math.min(hours, SCENT_MAX_STEP_HOURS) : 0;
}
export { adultScentActor as isAdultScentActor } from './adulthood.mjs';
