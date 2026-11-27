import type { ChatMessage } from "../shared/chat.ts";
import { parseDueDate, todayInTaskTimeZone } from "../shared/dates.ts";
import { interpretWithDeepSeek } from "./intent.ts";
import type { NewTask, Task, TaskStore } from "./task-store.ts";

export type { ChatMessage } from "../shared/chat.ts";

function describe(task: Task): string {
  const details = [task.done ? "已完成" : "待办"];
  if (task.dueDate) details.push(`到期 ${task.dueDate}`);
  if (task.priority) details.push(`${task.priority}优先级`);
  if (task.effort) details.push(`工作量${task.effort}`);
  return `「${task.title}」（${details.join(" · ")}）`;
}

function list(tasks: Task[], todayOnly = false): string {
  const selected = todayOnly
    ? tasks.filter((task) => task.dueDate === todayInTaskTimeZone() && !task.done)
    : tasks;
  if (!selected.length) {
    if (!todayOnly) return "清单是空的。可以说「帮我记一下买牛奶」。";
    const undated = tasks.filter((task) => !task.done && !task.dueDate);
    return undated.length
      ? `今天没有到期的待办任务。另有 ${undated.length} 条待办尚未设置到期日期：${undated.map((task) => `「${task.title}」`).join("、")}。可以说「把买牛奶设为今天到期」。`
      : "今天没有到期的待办任务。";
  }
  const priorityRank = (task: Task) =>
    ({ 高: 0, 中: 1, 低: 2 })[task.priority as "高" | "中" | "低"] ?? 3;
  const pending = selected.filter((task) => !task.done);
  const completed = selected.filter((task) => task.done);
  const displayGroup = (group: Task[], symbol: string, sortByPriority: boolean) => {
    const ids = new Set(group.map((task) => task.id));
    const ordered = sortByPriority
      ? [...group].sort((a, b) => priorityRank(a) - priorityRank(b))
      : group;
    const lines: string[] = [];
    const seen = new Set<string>();
    const append = (task: Task, depth: number) => {
      if (seen.has(task.id)) return;
      seen.add(task.id);
      const indent = "  ".repeat(depth);
      const parent = tasks.find((item) => item.id === task.parentId);
      const parentNote = parent && !ids.has(parent.id) ? `  ↳ ${parent.title}` : "";
      lines.push(`${indent}${depth ? "↳ " : ""}${symbol} ${task.title}${parentNote}`);
      const details = [
        task.dueDate ? `${task.dueDate} 到期` : undefined,
        task.priority ? `${task.priority}优先级` : undefined,
        task.effort ? `工作量${task.effort}` : undefined,
      ].filter(Boolean);
      if (details.length) lines.push(`${indent}   ${details.join(" · ")}`);
      for (const child of ordered.filter((item) => item.parentId === task.id))
        append(child, depth + 1);
    };
    for (const task of ordered.filter((item) => !item.parentId || !ids.has(item.parentId)))
      append(task, 0);
    for (const task of ordered) append(task, 0);
    return lines.join("\n");
  };
  const lines: string[] = [];
  if (pending.length)
    lines.push(`待办 ${pending.length} 项\n\n${displayGroup(pending, "○", true)}`);
  if (completed.length)
    lines.push(`已完成 ${completed.length} 项\n\n${displayGroup(completed, "✓", false)}`);
  return lines.join("\n\n");
}

function normalize(text: string): string {
  return text.replace(/[\s，。！？、,.!?「」“”"']/g, "").replace(/这条|这个|任务|待办/g, "");
}

function findTask(tasks: Task[], phrase: string): Task[] {
  const query = normalize(phrase)
    .replace(/^(?:请|帮我|给我)?(?:把|将)?/, "")
    .replace(
      /(?:标记为已完成|标记完成|买好了|办好了|做完了|完成了|删掉|删除|移除|取消|完成|做完|好了|吧|了)+$/g,
      "",
    );
  if (!query) return [];
  const exact = tasks.filter((task) => normalize(task.title) === query);
  if (exact.length) return exact;
  return tasks.filter(
    (task) => normalize(task.title).includes(query) || query.includes(normalize(task.title)),
  );
}

function titleFromCreate(text: string): string {
  return text
    .replace(
      /^(?:请|麻烦|帮我|给我)?(?:再)?(?:记一下|记一条|记个|添加|新增|创建|加一条|加个|提醒我|我要|待办(?:是|：|:)?)/,
      "",
    )
    .replace(/^(?:任务|待办)(?:是|：|:)?/, "")
    .replace(/(?:吧|哦|。|！|!)$/, "")
    .replace(
      /(?:今天|明天|后天|(?:下周|本周|这周|周|星期)[一二三四五六日天]|\d{4}-\d{1,2}-\d{1,2})(?:到期|截止|之前|前)?(?:的)?/g,
      "",
    )
    .replace(/(?:高|中|低)优先级|优先级(?:高|中|低)|工作量(?:小|中|大)/g, "")
    .replace(/^[，,：:\s]+|[，,：:\s]+$/g, "")
    .replace(/[，,]{2,}/g, "，")
    .trim();
}

export function createAgent(
  tasks: TaskStore,
  interpret: (
    messages: ChatMessage[],
    tasks: Task[],
  ) => Promise<string | null> = interpretWithDeepSeek,
) {
  function handle(text: string): string {
    const all = tasks.list();

    if (
      /^(?:请|帮我)?撤销(?:刚才|上一步|上次|最近)?(?:的)?(?:操作|修改|删除|添加|创建)?[吧。！!]?$/.test(
        text,
      )
    )
      return tasks.undo()
        ? `已撤销最近一次任务修改。\n\n${list(tasks.list())}`
        : "没有可撤销的任务修改。";

    if (
      /^(?:请|麻烦|帮我|给我)?(?:再)?(?:记一下|记一条|记个|添加|新增|创建|加一条|加个|提醒我|我要|待办)/.test(
        text,
      )
    ) {
      const title = titleFromCreate(text);
      if (!title || title.length > 200)
        return "任务标题应为 1 至 200 个字符，请重新说一下要记什么。";
      const input: NewTask = { title };
      const date = parseDueDate(text);
      if (date) input.dueDate = date;
      const priority = text.match(/(?:优先级(?:是|为)?|设为)(高|中|低)|(高|中|低)优先级/);
      if (priority) input.priority = (priority[1] ?? priority[2]) as "高" | "中" | "低";
      const effort = text.match(/工作量(?:是|为)?(小|中|大)/);
      if (effort) input.effort = effort[1] as "小" | "中" | "大";
      return `已新增${describe(tasks.create(input))}。`;
    }

    const subtaskList = text.match(
      /^(?:请|帮我)?(?:查看|看看|列出|显示)?(.+?)的子任务(?:有哪些|是什么|清单|列表)?[？?。]?$/,
    );
    if (subtaskList) {
      const parents = findTask(all, subtaskList[1]);
      if (parents.length !== 1)
        return parents.length ? "找到多条可能的父任务，请说得更具体一些。" : "没找到父任务。";
      const children = all.filter((task) => task.parentId === parents[0].id);
      return children.length
        ? `「${parents[0].title}」的子任务：\n${list(children)}`
        : `「${parents[0].title}」还没有子任务。`;
    }

    const scopedSubtask = text.match(
      /^(?:请|帮我)?(?:把|将)?(.+?)的子任务[：:\s]*[「“]?(.+?)[」”]?(标记为已完成|标记完成|完成|做完了|做完|删掉|删除)(?:吧|。)?$/,
    );
    if (scopedSubtask) {
      const parents = findTask(all, scopedSubtask[1]);
      if (parents.length !== 1)
        return parents.length ? "找到多条可能的父任务，请说得更具体一些。" : "没找到父任务。";
      const children = findTask(
        all.filter((task) => task.parentId === parents[0].id),
        scopedSubtask[2],
      );
      if (!children.length) return `「${parents[0].title}」下没找到这条子任务。`;
      if (children.length > 1) return "找到多条同名子任务，请先明确要操作哪一条。";
      if (/删掉|删除/.test(scopedSubtask[3])) {
        tasks.remove(children[0].id);
        return `已删除「${parents[0].title}」的子任务${describe(children[0])}。`;
      }
      if (children[0].done) return `${describe(children[0])}已经完成了。`;
      const updated = tasks.update(children[0].id, { done: true });
      return `已完成「${parents[0].title}」的子任务${describe(updated!)}。`;
    }

    const dueUpdate = text.match(
      /^(?:请|帮我)?(?:把|将)?(.+?)(?:设为|改为|定在|安排在)?(今天|明天|后天|(?:下周|本周|这周|周|星期)[一二三四五六日天]|\d{4}-\d{1,2}-\d{1,2})(?:到期|截止)(?:吧|。)?$/,
    );
    if (dueUpdate && !/^(?:记|添加|新增|创建)/.test(text)) {
      const matches = findTask(all, dueUpdate[1]);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      const date = parseDueDate(dueUpdate[2]);
      if (!date) return "日期无效，请使用今天、明天、后天或 YYYY-MM-DD。";
      const updated = tasks.update(matches[0].id, { dueDate: date });
      return `已设置${describe(updated!)}。`;
    }

    const effortUpdate =
      text.match(
        /^(?:请|帮我)?(?:把|将)?(.+?)(?:的)?工作量(?:设为|改为|调为|是|为)?(小|中|大)(?:吧|。)?$/,
      ) ?? text.match(/^(?:请|帮我)?(?:把|将)?(.+?)(?:设为|改为|调为)(小|中|大)工作量(?:吧|。)?$/);
    if (effortUpdate && !/^(?:记|添加|新增|创建)/.test(text)) {
      const matches = findTask(all, effortUpdate[1]);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      const updated = tasks.update(matches[0].id, {
        effort: effortUpdate[2] as "小" | "中" | "大",
      });
      return `已设置${describe(updated!)}。`;
    }

    const statusChange = text.match(
      /^(?:请|帮我)?(?:把|将)?(.+?)(?:改成|改为|设为|标记为)(已完成|完成|未完成|待办)(?:吧|。)?$/,
    );
    if (statusChange) {
      const matches = findTask(all, statusChange[1]);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      const done = statusChange[2] === "已完成" || statusChange[2] === "完成";
      if (done && all.some((task) => task.parentId === matches[0].id && !task.done))
        return `「${matches[0].title}」还有未完成子任务，请先完成它们。`;
      if (matches[0].done === done) return `${describe(matches[0])}已经是这个状态。`;
      const updated = tasks.update(matches[0].id, { done });
      return done ? `已完成${describe(updated!)}。` : `已重新设为待办：${describe(updated!)}。`;
    }

    const rename = text.match(
      /^(?:请|帮我)?(?:把|将)?(.+?)(?:的)?(?:标题|名称)?(?:改成|重命名为)(.+?)(?:吧|。)?$/,
    );
    if (rename) {
      const matches = findTask(all, rename[1]);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      const title = rename[2].trim();
      if (!title || title.length > 200) return "任务标题应为 1 至 200 个字符。";
      const updated = tasks.update(matches[0].id, { title });
      return `已将「${matches[0].title}」改为${describe(updated!)}。`;
    }

    const reopen = text.match(
      /^(?:请|帮我)?(?:把|将)?(.+?)(?:改为|设为|标记为)(?:未完成|待办)(?:吧|。)?$/,
    );
    if (reopen) {
      const matches = findTask(all, reopen[1]);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      if (!matches[0].done) return `${describe(matches[0])}已经是待办状态。`;
      const updated = tasks.update(matches[0].id, { done: false });
      return `已重新设为待办：${describe(updated!)}。`;
    }

    const priorityUpdate =
      text.match(/^(?:请|帮我)?(?:把|将)?(.+?)(?:设为|改为|调为)(高|中|低)优先级(?:吧|。)?$/) ??
      text.match(
        /^(?:请|帮我)?(?:把|将)?(.+?)(?:的)?优先级(?:设为|改为|调为|是|为)?(高|中|低)(?:吧|。)?$/,
      );
    if (priorityUpdate && !/^(?:记|添加|新增|创建)/.test(text)) {
      const matches = findTask(all, priorityUpdate[1]);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      const updated = tasks.update(matches[0].id, {
        priority: priorityUpdate[2] as "高" | "中" | "低",
      });
      return `已设置${describe(updated!)}。`;
    }

    const priorityQuery = text.match(/(?:高|中|低)优先级|优先级(?:是|为)?(?:高|中|低)/)?.[0];
    if (
      priorityQuery &&
      /(?:哪些|什么|查看|看看|列出|显示|清单|列表)/.test(text) &&
      !/^(?:记|添加|新增|创建)/.test(text)
    ) {
      const priority = priorityQuery.match(/[高中低]/)?.[0];
      const matches = all.filter((task) => task.priority === priority);
      return matches.length
        ? `${priority}优先级任务：\n${list(matches)}`
        : `目前没有${priority}优先级任务。`;
    }

    if (/今天.*(?:到期|截止)|(?:到期|截止).*今天/.test(text)) return list(all, true);
    if (
      /(?:查看|看看|列出|显示|有哪些|清单|列表|待办[？?]?$)/.test(text) &&
      !/^(?:添加|新增|创建|记)/.test(text)
    )
      return list(all);

    if (/(?:删掉|删除|移除)(?:吧|。)?$|^(?:请|帮我)?(?:删除|移除)/.test(text)) {
      const matches = findTask(all, text);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      const hasChildren = all.some((task) => task.parentId === matches[0].id);
      tasks.remove(matches[0].id);
      return `已删除${describe(matches[0])}${hasChildren ? "及其子任务" : ""}。`;
    }

    if (
      /(?:完成|做完|好了|办好了|买好了)/.test(text) &&
      !/^(?:请|麻烦|帮我|给我)?(?:再)?(?:记|添加|新增|创建|加一条|加个|提醒我)/.test(text)
    ) {
      const matches = findTask(all, text);
      if (!matches.length) return "没找到对应的任务，请说出清单中的任务名称。";
      if (matches.length > 1)
        return `找到多条可能的任务：${matches.map(describe).join("、")}。请说得更具体一些。`;
      if (matches[0].done) return `${describe(matches[0])}已经完成了。`;
      const pendingChildren = all.filter((task) => task.parentId === matches[0].id && !task.done);
      if (pendingChildren.length)
        return `「${matches[0].title}」还有 ${pendingChildren.length} 条未完成子任务，请先完成它们。`;
      const updated = tasks.update(matches[0].id, { done: true });
      return `已完成${describe(updated!)}。`;
    }

    const subtask = text.match(/^(?:给|为)(.+?)(?:加|添加|创建)(?:一个|一条)?子任务[：:]?(.+)$/);
    if (subtask) {
      const parents = findTask(all, subtask[1]);
      if (parents.length !== 1)
        return parents.length
          ? "找到多条同名父任务，请先明确要操作哪一条。"
          : "没找到父任务，请先创建它。";
      if (parents[0].done) return "父任务已经完成，请先选择一条未完成任务。";
      const title = subtask[2].trim();
      if (!title || title.length > 200) return "子任务标题应为 1 至 200 个字符。";
      const created = tasks.create({ title, parentId: parents[0].id });
      return `已为「${parents[0].title}」新增子任务${describe(created)}。`;
    }

    return help;
  }

  const help =
    "我可以帮你新增、查看、完成和删除任务。例如说「帮我记一下买牛奶」或「看看我的清单」。";
  return async function reply(messages: ChatMessage[]): Promise<string> {
    const direct = handle(messages.at(-1)?.content.trim() ?? "");
    if (direct !== help) return direct;
    try {
      const command = await interpret(messages, tasks.list());
      if (command) {
        const answer = handle(command);
        if (answer !== help) return answer;
      }
    } catch (error) {
      const status = error && typeof error === "object" && "status" in error ? error.status : null;
      if (status === 402)
        return "DeepSeek API 账户余额不足，模型暂时无法识别这句话。请到 DeepSeek 开放平台查看余额或充值。常见待办指令仍可继续使用。";
      if (status === 401)
        return "DeepSeek API Key 无效，请检查本地 .env 中的 DEEPSEEK_API_KEY，并重启服务。";
      console.error("DeepSeek 意图识别失败：", error);
      return "DeepSeek 暂时无法处理这句话，请稍后重试，或用更明确的待办指令。";
    }
    return help;
  };
}
