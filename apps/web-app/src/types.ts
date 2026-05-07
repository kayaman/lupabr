export type Source = {
  date: string;
  name: string;
  url: string;
};

export type ConversationSummary = {
  id: string;
  label: string;
  meta: string;
};

export type BarRow = {
  label: string;
  value: number;
  formatted: string;
};

export type TableHeader = {
  label: string;
  num?: boolean;
};

export type ComparisonAnchor = { anchor: string; text: string };

export type AnswerBlock =
  | { kind: 'lead'; text: string }
  | { kind: 'body'; text: string }
  | {
      kind: 'callout';
      eyebrow: string;
      number: string;
      label: string;
      comparison?: ComparisonAnchor[];
    }
  | { kind: 'bar-chart'; rows: BarRow[]; accentIdx?: number }
  | { kind: 'line-chart'; rows: BarRow[]; accentIdx?: number }
  | {
      kind: 'data-table';
      headers: TableHeader[];
      rows: ReadonlyArray<readonly string[]>;
    };

export type ChatTurn =
  | { role: 'user'; text: string }
  | {
      role: 'assistant';
      blocks: AnswerBlock[];
      streaming?: boolean;
      followUps?: string[];
    };
