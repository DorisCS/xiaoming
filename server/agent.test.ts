import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgent } from "./agent.ts";
import { createJsonTaskStore } from "./task-store.ts";

test("验收对话完成新增、查看、完成、删除和持久化", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json");
  const store = createJsonTaskStore(filename);
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);

  assert.match(await say("帮我记一下买牛奶"), /已新增.*买牛奶/);
  assert.match(await say("再记一条取快递"), /已新增.*取快递/);
  const firstList = await say("我有哪些任务？");
  assert.match(firstList, /买牛奶/);
  assert.match(firstList, /取快递/);
  assert.match(await say("牛奶买好了"), /已完成.*买牛奶/);
  assert.match(await say("取快递这条删掉吧"), /已删除.*取快递/);
  const lastList = await say("再给我看看清单");
  assert.match(lastList, /买牛奶/);
  assert.doesNotMatch(lastList, /取快递/);
  assert.deepEqual(
    createJsonTaskStore(filename)
      .list()
      .map(({ title, done }) => ({ title, done })),
    [{ title: "买牛奶", done: true }],
  );
});

test("到期、优先级、工作量、子任务与重复标题", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);
  await say("添加明天交报告，高优先级，工作量大");
  assert.equal(store.list()[0].priority, "高");
  assert.equal(store.list()[0].effort, "大");
  assert.ok(store.list()[0].dueDate);
  await say("给交报告加子任务：写提纲");
  assert.equal(store.list()[1].parentId, store.list()[0].id);
  const displayed = await say("看看清单");
  assert.match(displayed, /写提纲/);
  assert.match(displayed, /○ 交报告[\s\S]*↳ ○ 写提纲/);
  assert.doesNotMatch(displayed, /「交报告」（待办/);
  await say("添加买牛奶");
  await say("添加买牛奶");
  assert.match(await say("买牛奶完成了"), /多条/);
  assert.equal(store.list().filter((task) => task.title === "买牛奶" && task.done).length, 0);
  assert.match(await say("请把交报告标记为已完成"), /未完成子任务/);
  assert.match(await say("把交报告的子任务写提纲标记完成"), /已完成.*写提纲/);
  assert.match(await say("请把交报告标记为已完成"), /已完成.*交报告/);
});

test("按父任务查看、完成和删除子任务，删除父任务清理子任务", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);
  await say("添加旅行计划");
  await say("添加搬家计划");
  await say("给旅行计划加子任务：买票");
  await say("给搬家计划加子任务：买票");
  assert.match(await say("查看旅行计划的子任务"), /买票/);
  assert.match(await say("把旅行计划的子任务买票标记完成"), /已完成.*买票/);
  assert.equal(store.list().find((task) => task.parentId === store.list()[0].id)?.done, true);
  assert.equal(store.list().find((task) => task.parentId === store.list()[1].id)?.done, false);
  assert.match(await say("把搬家计划的子任务买票删掉"), /已删除.*买票/);
  assert.match(await say("删除旅行计划"), /子任务/);
  assert.equal(
    store.list().some((task) => task.title === "买票"),
    false,
  );
});

test("已有任务可以补设今天到期，并在今日清单中查到", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);
  await say("添加买牛奶");
  assert.match(await say("今天有哪些任务到期"), /尚未设置到期日期.*买牛奶/);
  assert.match(await say("把买牛奶设为今天到期"), /已设置.*买牛奶.*到期/);
  assert.match(await say("今天有哪些任务到期"), /买牛奶/);
});

test("可以按优先级查询，待办按高、中、低和未设置排序", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);
  await say("添加普通任务");
  await say("添加低级任务，低优先级");
  await say("添加高级任务，高优先级");
  await say("添加中级任务，中优先级");
  assert.match(await say("高优先级里面有什么任务"), /高级任务/);
  assert.doesNotMatch(await say("高优先级里面有什么任务"), /低级任务/);
  const pending = await say("看看清单");
  assert.ok(pending.indexOf("高级任务") < pending.indexOf("中级任务"));
  assert.ok(pending.indexOf("中级任务") < pending.indexOf("低级任务"));
  assert.ok(pending.indexOf("低级任务") < pending.indexOf("普通任务"));
  assert.match(await say("把普通任务设为高优先级"), /已设置.*高优先级/);
  assert.match(await say("高优先级有哪些任务"), /普通任务/);
});

test("可以修改已有待办的工作量、优先级、标题和状态", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);
  await say("添加去旅游");
  assert.match(await say("旅游的工作量中"), /已设置.*工作量中/);
  assert.equal(store.list()[0].effort, "中");
  assert.match(await say("旅游的优先级高"), /已设置.*高优先级/);
  assert.equal(store.list()[0].priority, "高");
  assert.match(await say("把去旅游改成去海边旅游"), /去海边旅游/);
  assert.equal(store.list()[0].title, "去海边旅游");
  await say("去海边旅游完成了");
  assert.match(await say("把去海边旅游改为待办"), /重新设为待办/);
  assert.equal(store.list()[0].done, false);
  assert.match(await say("把去海边旅游改成已完成"), /已完成.*去海边旅游/);
  assert.equal(store.list()[0].title, "去海边旅游");
});

test("本地规则无法理解时使用模型解释，已识别的指令不调用模型", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  store.create("去旅游");
  let calls = 0;
  const reply = createAgent(store, async () => {
    calls++;
    return "把旅游的工作量设为中";
  });
  assert.match(await reply([{ role: "user", content: "看看清单" }]), /去旅游/);
  assert.equal(calls, 0);
  assert.match(await reply([{ role: "user", content: "旅游这事估计花中等精力" }]), /工作量中/);
  assert.equal(store.list()[0].effort, "中");
  assert.equal(calls, 1);
});

test("模型提供的任务名称含操作词时不会误删", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  store.create("删除买牛奶");
  const reply = createAgent(store, async () => "把删除买牛奶标记为已完成");
  assert.match(await reply([{ role: "user", content: "那件带删除两字的事处理妥当" }]), /已完成/);
  assert.equal(store.list().length, 1);
  assert.equal(store.list()[0].done, true);
});

test("模型余额不足时给出明确提示", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = createJsonTaskStore(join(directory, "tasks.json"));
  const reply = createAgent(store, async () => {
    throw { status: 402 };
  });
  assert.match(await reply([{ role: "user", content: "旅游估计挺费劲" }]), /余额不足/);
});

test("下周一到期和撤销最近一次删除在重启存储后仍可用", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "todo-agent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, "tasks.json");
  const store = createJsonTaskStore(filename);
  const reply = createAgent(store);
  const say = (content: string) => reply([{ role: "user", content }]);
  assert.match(await say("添加下周一交报告"), /交报告.*到期/);
  assert.equal(store.list()[0].title, "交报告");
  assert.ok(store.list()[0].dueDate);
  await say("给交报告加子任务：写提纲");
  await say("删除交报告");
  assert.equal(store.list().length, 0);
  const restarted = createJsonTaskStore(filename);
  assert.equal(restarted.undo(), true);
  assert.deepEqual(
    restarted.list().map((task) => task.title),
    ["交报告", "写提纲"],
  );
  assert.equal(restarted.undo(), false);
  assert.match(await say("撤销"), /没有可撤销/);
});
