import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const storedTask = z.looseObject({
  id: z.string(),
  title: z.string(),
  done: z.boolean(),
  dueDate: z.iso.date().optional(),
  priority: z.union([z.enum(["低", "中", "高"]), z.number()]).optional(),
  effort: z.enum(["小", "中", "大"]).optional(),
  parentId: z.string().optional(),
});
const taskList = z.array(storedTask);
export type Task = z.infer<typeof storedTask>;
export type TaskChanges = Partial<Pick<Task, "title" | "done" | "dueDate" | "priority" | "effort">>;
export type NewTask = Pick<Task, "title"> &
  Partial<Pick<Task, "dueDate" | "priority" | "effort" | "parentId">>;

export interface TaskStore {
  list(): Task[];
  create(input: string | NewTask): Task;
  update(id: string, changes: TaskChanges): Task | undefined;
  remove(id: string): boolean;
  undo(): boolean;
}

export function createJsonTaskStore(filename: string): TaskStore {
  const undoFilename = filename + ".undo";
  function list(): Task[] {
    if (!existsSync(filename)) return [];
    return taskList.parse(JSON.parse(readFileSync(filename, "utf8")));
  }

  // 同一服务进程内同步完成读写；替换文件前，原清单始终完整可读。
  function save(tasks: Task[], recordUndo = true) {
    mkdirSync(dirname(filename), { recursive: true });
    if (recordUndo) {
      const backup = undoFilename + ".tmp";
      writeFileSync(backup, JSON.stringify(list(), null, 2) + "\n");
      renameSync(backup, undoFilename);
    }
    const temporary = filename + ".tmp";
    writeFileSync(temporary, JSON.stringify(tasks, null, 2) + "\n");
    renameSync(temporary, filename);
  }

  return {
    list,

    create(input) {
      const details = typeof input === "string" ? { title: input } : input;
      const task = { id: randomUUID(), ...details, done: false };
      save([...list(), task]);
      return task;
    },

    update(id, changes) {
      const tasks = list();
      const task = tasks.find((item) => item.id === id);
      if (!task) return undefined;

      Object.assign(task, changes);
      save(tasks);
      return task;
    },

    remove(id) {
      const tasks = list();
      const removed = new Set([id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const task of tasks) {
          if (task.parentId && removed.has(task.parentId) && !removed.has(task.id)) {
            removed.add(task.id);
            changed = true;
          }
        }
      }
      const remaining = tasks.filter((task) => !removed.has(task.id));
      if (remaining.length === tasks.length) return false;

      save(remaining);
      return true;
    },

    undo() {
      if (!existsSync(undoFilename)) return false;
      const previous = taskList.parse(JSON.parse(readFileSync(undoFilename, "utf8")));
      save(previous, false);
      unlinkSync(undoFilename);
      return true;
    },
  };
}
