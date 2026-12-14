const decimal = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });

export function metricValue(amount: number, unit: string, target?: number) {
  let value = decimal.format(amount);
  // Keep the direction visible even when both numbers round to the same label.
  if (target !== undefined && amount !== target && value === decimal.format(target)) {
    value = (amount < target ? '< ' : '> ') + value;
  }
  if (unit === 'percent') return `${value}%`;
  if (unit === 'count') return value;
  return `${value} ${amount === 1 ? unit.replace(/s$/, '') : unit}`;
}
