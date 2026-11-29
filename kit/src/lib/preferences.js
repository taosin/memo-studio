const PAGE_SIZE_KEY = 'memo-page-size';

export function getResourcePageSize() {
  try {
    const value = Number(localStorage.getItem(PAGE_SIZE_KEY));
    return Number.isInteger(value) && value >= 5 && value <= 100 ? value : 20;
  } catch {
    return 20;
  }
}

export function saveResourcePageSize(value) {
  if (!Number.isInteger(value) || value < 5 || value > 100) {
    throw new Error('请输入 5 到 100 之间的整数');
  }
  localStorage.setItem(PAGE_SIZE_KEY, String(value));
  return value;
}
