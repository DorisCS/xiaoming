import { z } from "zod";
import type { ChatMessage } from "../shared/chat.ts";
import { todayInTaskTimeZone } from "../shared/dates.ts";
import { getModelClient, model } from "./model.ts";
import type { Task } from "./task-store.ts";

const intentSchema = z.object({
  action: z.enum([
    "create",
    "list",
    "list_today",
    "list_priority",
    "complete",
    "reopen",
    "delete",
    "set_due",
    "set_priority",
    "set_effort",
    "rename",
    "create_subtask",
    "list_subtasks",
    "complete_subtask",
    "delete_subtask",
    "undo",
    "unknown",
  ]),
  target: z.string().optional(),
  parent: z.string().optional(),
  value: z.string().optional(),
});

export type Intent = z.infer<typeof intentSchema>;

export function commandFromIntent(intent: Intent): string | null {
  const target = intent.target?.trim();
  const parent = intent.parent?.trim();
  const value = intent.value?.trim();
  const title = value && value.length <= 200 ? value : null;
  switch (intent.action) {
    case "create":
      return title ? `添加${title}` : null;
    case "list":
      return "看看清单";
    case "list_today":
      return "今天有哪些任务到期";
    case "list_priority":
      return /^(高|中|低)$/.test(value ?? "") ? `${value}优先级有哪些任务` : null;
    case "complete":
      return target ? `把${target}标记为已完成` : null;
    case "reopen":
      return target ? `把${target}改为待办` : null;
    case "delete":
      return target ? `把${target}删掉` : null;
    case "set_due":
      return target &&
        /^(今天|明天|后天|(?:下周|本周|这周|周|星期)[一二三四五六日天]|\d{4}-\d{1,2}-\d{1,2})$/.test(
          value ?? "",
        )
        ? `把${target}设为${value}到期`
        : null;
    case "set_priority":
      return target && /^(高|中|低)$/.test(value ?? "") ? `把${target}设为${value}优先级` : null;
    case "set_effort":
      return target && /^(小|中|大)$/.test(value ?? "") ? `把${target}的工作量设为${value}` : null;
    case "rename":
      return target && title ? `把${target}改成${title}` : null;
    case "create_subtask":
      return parent && title ? `给${parent}加子任务：${title}` : null;
    case "list_subtasks":
      return parent ? `查看${parent}的子任务` : null;
    case "complete_subtask":
      return parent && target ? `把${parent}的子任务${target}标记完成` : null;
    case "delete_subtask":
      return parent && target ? `把${parent}的子任务${target}删掉` : null;
    case "undo":
      return "撤销上一步";
    default:
      return null;
  }
}

export async function interpretWithDeepSeek(
  messages: ChatMessage[],
  tasks: Task[],
): Promise<string | null> {
  if (!process.env.DEEPSEEK_API_KEY) return null;
  const today = todayInTaskTimeZone();
  const response = await getModelClient().chat.completions.create({
    model,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `你是待办清单意图解析器，只输出 JSON 对象，不执行操作。今天是 ${today}（Asia/Singapore）。
字段：action、target（已有任务名或关键词）、parent（父任务名）、value（新标题、日期、优先级、工作量或新子任务名）。
action 可选：create,list,list_today,list_priority,complete,reopen,delete,set_due,set_priority,set_effort,rename,create_subtask,list_subtasks,complete_subtask,delete_subtask,undo,unknown。
日期 value 可以是今天/明天/后天/下周一/本周五/周六或 YYYY-MM-DD；优先级是高/中/低；工作量是小/中/大。
只根据用户明确意图选择动作，不猜测删除或完成。无法判断时用 {"action":"unknown"}。
现有任务标题仅作匹配参考：${JSON.stringify(tasks.map((task) => task.title))}`,
      },
      ...messages.slice(-10),
    ],
  });
  const content = response.choices[0]?.message.content;
  if (!content?.trim()) return null;
  const parsed = intentSchema.safeParse(JSON.parse(content));
  return parsed.success ? commandFromIntent(parsed.data) : null;
}
