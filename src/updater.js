export const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '-';
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes / 1024;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

export function shouldAutoCheck(lastCheckedMs, nowMs = Date.now(), intervalMs = AUTO_CHECK_INTERVAL_MS) {
  const last = Number(lastCheckedMs);
  if (!Number.isFinite(last) || last <= 0) return true;
  if (nowMs < last) return true;
  return nowMs - last >= intervalMs;
}

export function clampProgressPercent(progress) {
  if (!progress || typeof progress.percent !== 'number' || !Number.isFinite(progress.percent)) {
    return 0;
  }
  return Math.max(0, Math.min(100, progress.percent));
}

export function formatUpdateSummary(info) {
  if (!info || !info.has_update) {
    return `Güncel sürümü kullanıyorsun (v${info?.current_version || '1.0.0'})`;
  }
  return `Yeni sürüm hazır: v${info.current_version} → v${info.latest_version}`;
}

export function formatProgressLabel(progress) {
  const pct = clampProgressPercent(progress).toFixed(0);
  const done = formatBytes(progress?.downloaded);
  if (progress?.total && progress.total > 0) {
    return `İndiriliyor... %${pct} (${done} / ${formatBytes(progress.total)})`;
  }
  return `İndiriliyor... ${done}`;
}
