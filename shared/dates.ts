export const TASK_TIME_ZONE = "Asia/Singapore";

export function todayInTaskTimeZone(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TASK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function shiftedDate(today: string, days: number): string {
  const [year, month, day] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

export function parseDueDate(text: string, now = new Date()): string | undefined {
  const iso = text.match(/\d{4}-\d{1,2}-\d{1,2}/)?.[0];
  if (iso) {
    const [year, month, day] = iso.split("-");
    const value = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
      ? value
      : undefined;
  }
  const today = todayInTaskTimeZone(now);
  if (text.includes("后天")) return shiftedDate(today, 2);
  if (text.includes("明天")) return shiftedDate(today, 1);
  if (text.includes("今天")) return today;

  const weekday = text.match(/(下周|本周|这周|周|星期)([一二三四五六日天])/);
  if (!weekday) return undefined;
  const dayNumber: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    日: 7,
    天: 7,
  };
  const target = dayNumber[weekday[2]];
  const [year, month, day] = today.split("-").map(Number);
  const current = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;
  const offset =
    weekday[1] === "下周"
      ? 7 - current + target
      : weekday[1] === "本周" || weekday[1] === "这周"
        ? target - current
        : (target - current + 7) % 7;
  return shiftedDate(today, offset);
}
