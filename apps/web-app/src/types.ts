export type SourceKind = 'empenho' | 'contrato' | 'orgao' | 'servidor' | 'documento';

export type RelatedSource = {
  name: string;
  url: string;
  kind?: SourceKind;
  id?: string;
  valor?: string;
  notas?: string;
};

export type Source = {
  date: string;
  name: string;
  url: string;
  // NF-E-1: optional structured pointer for the drill-down drawer.
  kind?: SourceKind;
  id?: string;
  // Optional richer detail Claude may surface.
  orgao?: string;
  valor?: string;
  notas?: string;
  // NF-E-3: similar contracts/empenhos surfaced inside the drawer.
  related?: RelatedSource[];
};

export type ConversationSummary = {
  id: string;
  label: string;
  meta: string;
  // NF-G-1: starred conversations get an "Estrelados" sidebar section.
  starred?: boolean;
  // NF-G-1 phase 2: optional named collection bucket.
  collection?: string;
};

export type BarRow = {
  label: string;
  value: number;
  formatted: string;
  // NF-B-3: optional previous-year baseline for ghost bars.
  prev?: number;
  prevFormatted?: string;
  prevLabel?: string;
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
      kind: 'map-br';
      rows: { uf: string; value: number; formatted: string }[];
    }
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
      // NF-A-3: optional 1-sentence "por que isso importa" framer.
      lede?: string;
      // NF PWA-2 phase 2: placeholder shown for an /ask the user submitted
      // while offline. Replaced with the real answer once the outbox drains.
      queued?: boolean;
    };
