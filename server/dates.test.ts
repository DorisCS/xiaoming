import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDueDate, todayInTaskTimeZone } from "../shared/dates.ts";

test("相对日期按新加坡时区和自然周计算", () => {
  const now = new Date("2026-11-26T16:30:00Z"); // 新加坡时间 11 月 27 日 00:30，星期五
  assert.equal(todayInTaskTimeZone(now), "2026-11-27");
  assert.equal(parseDueDate("今天交报告", now), "2026-11-27");
  assert.equal(parseDueDate("明天交报告", now), "2026-11-28");
  assert.equal(parseDueDate("下周一交报告", now), "2026-11-30");
  assert.equal(parseDueDate("本周日交报告", now), "2026-11-29");
  assert.equal(parseDueDate("周一交报告", now), "2026-11-30");
  assert.equal(parseDueDate("2026-02-30 到期", now), undefined);
});
