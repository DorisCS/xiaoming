import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ChatMessage } from "../shared/chat.ts";
import { todayInTaskTimeZone } from "../shared/dates.ts";
import { requestReply } from "./chat-client.ts";
import { ChatHistory } from "./ChatHistory.tsx";

function isSendShortcut(event: KeyboardEvent<HTMLTextAreaElement>) {
  // 中文输入法会用 Enter 确认选词，部分浏览器此时只报告键码 229。
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  return event.key === "Enter" && !event.shiftKey && !composing;
}

const historyKey = "xiaoming-chat-history";

function readHistory(): ChatMessage[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(historyKey) ?? "[]");
    return Array.isArray(value) &&
      value.every(
        (item) =>
          item &&
          typeof item === "object" &&
          (item.role === "user" || item.role === "assistant") &&
          typeof item.content === "string",
      )
      ? value
      : [];
  } catch {
    return [];
  }
}

interface DueTask {
  title: string;
  dueDate: string;
}

async function fetchDueTasks(): Promise<DueTask[]> {
  const response = await fetch("/api/tasks");
  if (!response.ok) throw new Error("无法读取任务");
  const value: unknown = await response.json();
  if (!Array.isArray(value)) return [];
  const today = todayInTaskTimeZone();
  return value.filter(
    (item): item is DueTask & { done: false } =>
      item &&
      typeof item === "object" &&
      typeof item.title === "string" &&
      typeof item.dueDate === "string" &&
      item.dueDate <= today &&
      item.done === false,
  );
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>(readHistory);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [dueTasks, setDueTasks] = useState<DueTask[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(historyKey, JSON.stringify(messages.slice(-100)));
    } catch {
      // 浏览器禁用本地存储时，聊天仍可在当前页面继续。
    }
  }, [messages]);

  useEffect(() => {
    const refresh = () => {
      void fetchDueTasks()
        .then(setDueTasks)
        .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  async function send(text: string) {
    const content = text.trim();
    if (!content || pending) return;
    const outgoing: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(outgoing);
    setDraft("");
    setPending(true);
    setError("");
    try {
      const answer = await requestReply(outgoing);
      setMessages([...outgoing, { role: "assistant", content: answer }]);
      void fetchDueTasks()
        .then(setDueTasks)
        .catch(() => {});
    } catch (cause) {
      setMessages(messages);
      setDraft(text);
      setError(cause instanceof Error ? `发送失败：${cause.message}` : "发送失败，请重试。");
    } finally {
      setPending(false);
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return (
    <div className="app">
      <header>
        <img src="/logo.png" alt="" />
        <strong>TokeNow</strong>
        <span>小明智能体</span>
      </header>
      <main>
        {dueTasks.length > 0 && (
          <aside className="due-reminder" role="status">
            <strong>到期提醒 · {dueTasks.length} 项待处理</strong>
            <span>
              {dueTasks
                .slice(0, 3)
                .map((task) => task.title)
                .join("、")}
              {dueTasks.length > 3 ? "等" : ""}
            </span>
          </aside>
        )}
        <ChatHistory messages={messages} pending={pending} onSelectPrompt={send} />
        <div className="compose">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send(draft);
            }}
          >
            <textarea
              aria-label="消息"
              ref={input}
              placeholder="输入消息…"
              rows={2}
              value={draft}
              readOnly={pending}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (isSendShortcut(event)) {
                  event.preventDefault();
                  void send(draft);
                }
              }}
            />
            <button className="send" disabled={pending || !draft.trim()} aria-label="发送消息">
              ↑
            </button>
          </form>
          <small>Enter 发送 · Shift + Enter 换行</small>
        </div>
      </main>
    </div>
  );
}
