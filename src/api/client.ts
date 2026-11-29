/** Typed fetch wrappers over the Legal Helper REST API. */

import { acceptLanguage } from "@/i18n";
import type { HomePage, LearningOverview } from "@/types/learning";
import type { ChatDetail, ChatSettings, ChatSummary, RuntimeOptions, UsageSummary } from "@/types/chat";

async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("accept-language", acceptLanguage);
  const resp = await fetch(path, { ...options, headers });
  if (!resp.ok) throw new Error(await resp.text());
  if (resp.status === 204) return null as T;
  return (await resp.json()) as T;
}

function jsonBody(data: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  };
}

export const client = {
  runtimeOptions: () => api<RuntimeOptions>("/api/runtime-options"),
  usage: (month?: string) => api<UsageSummary>(`/api/usage${month ? `?month=${month}` : ""}`),

  home: () => api<HomePage>("/api/home"),
  learning: () => api<LearningOverview>("/api/learning"),
  learningRunNow: () => api<{ status: string }>("/api/learning/run", { method: "POST" }),
  deleteLesson: (slug: string) => api(`/api/learning/lessons/${encodeURIComponent(slug)}`, { method: "DELETE" }),
  messageFeedback: (chatId: string, messageId: string, rating: "up" | "down", note = "") =>
    api<{ ok: boolean }>(`/api/chats/${chatId}/messages/${messageId}/feedback`, jsonBody({ rating, note })),

  listChats: async (): Promise<{ chats: ChatSummary[] }> => {
    const r = await api<ChatSummary[] | { chats: ChatSummary[] }>("/api/chats");
    return { chats: Array.isArray(r) ? r : (r.chats ?? []) };
  },
  createChat: (title?: string, settings?: ChatSettings) =>
    api<ChatSummary>("/api/chats", jsonBody({ title, settings })),
  getChat: (id: string) => api<ChatDetail>(`/api/chats/${id}`),
  patchChat: (id: string, patch: Partial<{ title: string; archived: boolean; settings: ChatSettings }>) =>
    api<ChatSummary>(`/api/chats/${id}`, { ...jsonBody(patch), method: "PATCH" }),
  deleteChat: (id: string) => api(`/api/chats/${id}`, { method: "DELETE" }),

  /** Hand a message to the running turn (read at its next tool boundary). */
  steer: (chatId: string, text: string) =>
    api<{ accepted: boolean }>(`/api/chats/${chatId}/steer`, jsonBody({ text })),
  /** Take back a message not yet delivered. */
  unsteer: (chatId: string, text: string) =>
    api<{ removed: boolean }>(`/api/chats/${chatId}/steer`, { ...jsonBody({ text }), method: "DELETE" }),

  uploadToChat: async (chatId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api<{ id: string; chat_id: string; filename: string; path: string }>(
      `/api/chats/${chatId}/upload`,
      { method: "POST", body: form },
    );
  },

  exportMessage: (
    chatId: string,
    messageId: string,
    format: "pdf" | "docx",
    watermark?: string,
  ) =>
    api<{ id: string; name: string; url: string }>(
      `/api/chats/${chatId}/messages/${messageId}/export`,
      jsonBody(watermark ? { format, watermark } : { format }),
    ),
};
