/** Types shared by the server, the analytics code and the browser client. */

export interface UsageRecord {
  date: string; // YYYY-MM-DD
  service: string;
  region: string | null;
  requests: number;
  errors: number;
  p95_ms: number | null;
  cost_usd: number | null;
}

export type IssueType = 'rejected' | 'normalized' | 'duplicate' | 'conflict' | 'nulled' | 'gap';

export interface Issue {
  type: IssueType;
  message: string;
  row: unknown;
}

export interface Aggregate {
  requests: number;
  errors: number;
  errorRate: number | null;
  p95: number | null;
  cost: number | null;
  costPerDay: number | null;
  costDays: number;
}

export type Status = 'critical' | 'warning' | 'ok';
export type Severity = 'high' | 'medium';
export type Metric = 'errors' | 'latency' | 'cost';

export interface Insight {
  service: string;
  metric: Metric;
  severity: Severity;
  title: string;
  detail: string;
}

export interface DailyPoint {
  date: string;
  errorRate: number | null;
  p95: number | null;
  cost: number | null;
  requests: number;
}

export interface ServiceSummary extends Aggregate {
  service: string;
  region: string | null;
  recent: Aggregate | null;
  prior: Aggregate | null;
  status: Status;
  daily: DailyPoint[];
}

export interface Summary {
  range: { from: string | null; to: string | null; days: number };
  window: { days: number; recent: string[]; prior: string[] } | null;
  totals: Aggregate & { recent: Aggregate | null; prior: Aggregate | null };
  attention: number;
  services: ServiceSummary[];
  insights: Insight[];
}

export interface Meta {
  services: string[];
  from: string | undefined;
  to: string | undefined;
  issues: Issue[];
}

export interface Query {
  from?: string | undefined;
  to?: string | undefined;
  service?: string | undefined;
}
