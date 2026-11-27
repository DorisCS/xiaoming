import assert from "node:assert/strict";
import { test } from "node:test";
import { commandFromIntent } from "./intent.ts";

test("模型意图只能转换为受支持的任务命令", () => {
  assert.equal(
    commandFromIntent({ action: "set_effort", target: "旅游", value: "中" }),
    "把旅游的工作量设为中",
  );
  assert.equal(
    commandFromIntent({ action: "delete_subtask", parent: "旅行", target: "买票" }),
    "把旅行的子任务买票删掉",
  );
  assert.equal(commandFromIntent({ action: "set_priority", target: "旅游", value: "最高" }), null);
  assert.equal(commandFromIntent({ action: "unknown" }), null);
});
