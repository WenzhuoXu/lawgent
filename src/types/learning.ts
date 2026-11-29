/** The practice memory as the server reports it (`legal_helper/learning/`). */

export type HomeCard = { icon: string; title: string; sub: string; prompt: string; skill?: string };
export type HomeAttention = { title: string; detail: string; prompt?: string; chat_id?: string };
export type HomeNews = { title: string; source: string; url: string; date: string; why: string };

/** `{}` until the first daily run has written a front page. */
export type HomePage = {
  date?: string;
  cards?: HomeCard[];
  attention?: HomeAttention[];
  news_heading?: string;
  news?: HomeNews[];
};

export type Lesson = {
  slug: string;
  kind: string;
  when: string;
  body: string;
  evidence: string;
  updated: string;
  selected_30d: number;
};

export type LearningOverview = {
  enabled: boolean;
  running: boolean;
  profile: string;
  interests: string;
  lessons: Lesson[];
  problems: string[];
  state: {
    status?: string | null;
    last_run?: string | null;
    last_run_date?: string | null;
    summary?: string | null;
    error?: string | null;
    seconds?: number | null;
    by?: string | null;
    delta?: { chats: number; feedback: number; edits: number } | null;
  };
};
