import type { EntityAccess } from '@/server/entities/collection';

// Application-level shapes. Repositories map database rows into these, so pages
// and components never depend on table layouts.

export type Domain = 'core' | 'life' | 'kouture';
export type ActorType = 'owner' | 'agent' | 'assistant' | 'system';

export type OwnerProfile = {
  id: string;
  email: string;
  displayName: string;
  businessName: string;
  timezone: string;
};

// ── My Life ────────────────────────────────────────────────────────────────
export type TaskPriority = 'low' | 'normal' | 'high';
export type Task = {
  id: string;
  title: string;
  dueOn: string | null;
  priority: TaskPriority;
  status: 'open' | 'done' | 'archived';
  completedAt: string | null;
};

export type Habit = {
  id: string;
  name: string;
  targetPerWeek: number;
  /** Day keys (YYYY-MM-DD) logged within the requested window. */
  loggedDays: string[];
};

export type LifeEventCategory =
  | 'personal'
  | 'self_care'
  | 'fitness'
  | 'travel'
  | 'social'
  | 'other';
export type LifeEvent = {
  id: string;
  title: string;
  category: LifeEventCategory;
  startsAt: string;
  endsAt: string;
  location: string | null;
};

export type Goal = {
  id: string;
  title: string;
  area: 'personal' | 'health' | 'money' | 'beauty' | 'growth' | 'travel';
  targetValue: number;
  currentValue: number;
  unit: string | null;
  targetDate: string | null;
  status: 'active' | 'achieved' | 'paused';
};

// ── Kouture ────────────────────────────────────────────────────────────────
export type AppointmentStatus = 'booked' | 'confirmed' | 'completed' | 'no_show' | 'cancelled';
export type Appointment = {
  id: string;
  clientId: string | null;
  clientName: string;
  serviceName: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  priceCents: number;
  depositCents: number;
  source: 'nailzy' | 'manual' | 'import';
};

export type PaymentKind = 'deposit' | 'balance' | 'tip' | 'refund';
export type Payment = {
  id: string;
  appointmentId: string | null;
  kind: PaymentKind;
  method: 'stripe' | 'cash' | 'other';
  amountCents: number;
  receivedAt: string;
};

export type ExpenseCategory =
  | 'supplies'
  | 'rent'
  | 'marketing'
  | 'software'
  | 'education'
  | 'equipment'
  | 'fees'
  | 'other';
export type Expense = {
  id: string;
  category: ExpenseCategory;
  vendor: string | null;
  amountCents: number;
  spentOn: string;
};

export type ClientStats = {
  total: number;
  newThisMonth: number;
  /** Clients whose most recent completed visit is older than 60 days. */
  lapsed: number;
};

// ── Core ───────────────────────────────────────────────────────────────────
export type ApprovalActionType =
  | 'send_message'
  | 'publish_content'
  | 'change_appointment'
  | 'issue_refund'
  | 'make_purchase'
  | 'external_financial_access'
  | 'irreversible';

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'failed'
  | 'expired';

export type Approval = {
  id: string;
  domain: 'life' | 'kouture';
  requestedBy: string;
  actionType: ApprovalActionType;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  risk: 'low' | 'medium' | 'high';
  status: ApprovalStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  expiresAt: string;
  createdAt: string;
};

export type AuditEntry = {
  id: string;
  occurredAt: string;
  actorType: ActorType;
  actorId: string;
  domain: Domain;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string;
};

export type DateRange = { from: string; to: string };

// ── AI team ────────────────────────────────────────────────────────────────
export const AGENT_KEYS = [
  'ceo',
  'operations_manager',
  'client_relations',
  'marketing_director',
  'finance_manager',
  'inventory_manager',
  'business_analyst',
  'social_media_manager'
] as const;
export type AgentKey = (typeof AGENT_KEYS)[number];
export type AgentTaskStatus = 'open' | 'done' | 'dismissed';
export type AgentSeverity = 'info' | 'attention' | 'urgent';

export type AgentTask = {
  id: string;
  agentKey: AgentKey;
  sourceKey: string;
  title: string;
  detail: string | null;
  severity: AgentSeverity;
  href: string | null;
  status: AgentTaskStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
};

export type AgentMessage = {
  id: string;
  agentKey: AgentKey;
  author: 'agent' | 'owner';
  kind: 'briefing' | 'note' | 'reply';
  body: string;
  /** 'direct' is the owner's 1:1 chat with an agent; 'room' is the shared team room. */
  thread: AgentThread;
  createdAt: string;
};

export type AgentThread = 'direct' | 'room';

export type AgentFiling =
  | {
      kind: 'task';
      sourceKey: string;
      title: string;
      detail?: string | null;
      severity: AgentSeverity;
      href?: string | null;
    }
  | { kind: 'resolve'; sourceKey: string }
  | {
      kind: 'message';
      messageKind: 'briefing' | 'note' | 'reply';
      body: string;
      thread?: AgentThread;
    }
  | {
      kind: 'approval';
      sourceKey: string;
      actionType: ApprovalActionType;
      title: string;
      summary: string;
      payload: Record<string, unknown>;
      risk: 'low' | 'medium' | 'high';
    };

export interface LifeRepository {
  listOpenTasks(limit: number): Promise<Task[]>;
  setTaskDone(id: string, done: boolean): Promise<Task>;
  listHabits(window: { fromDay: string; toDay: string }): Promise<Habit[]>;
  setHabitLogged(habitId: string, day: string, logged: boolean): Promise<void>;
  listEvents(range: DateRange): Promise<LifeEvent[]>;
  listActiveGoals(): Promise<Goal[]>;
}

export interface KoutureRepository {
  listAppointments(range: DateRange): Promise<Appointment[]>;
  listPayments(range: DateRange): Promise<Payment[]>;
  listExpenses(range: { fromDay: string; toDay: string }): Promise<Expense[]>;
  clientStats(monthStart: string, lapsedBefore: string): Promise<ClientStats>;
}

export interface CoreRepository {
  getProfile(): Promise<OwnerProfile>;
  listApprovals(filter: { status?: ApprovalStatus; limit?: number }): Promise<Approval[]>;
  countPendingApprovals(): Promise<number>;
  decideApproval(
    id: string,
    decision: 'approved' | 'rejected',
    note: string | null
  ): Promise<Approval>;
  /** Approved → executed/failed, once. `result` is appended to the decision note. */
  completeApproval(id: string, outcome: 'executed' | 'failed', result: string): Promise<Approval>;
  listAudit(filter: { domain?: Domain; limit: number }): Promise<AuditEntry[]>;
}

export type AssistantTask = Omit<AgentTask, 'agentKey'>;
export type AssistantMessage = Omit<AgentMessage, 'agentKey' | 'author' | 'thread'> & {
  author: 'assistant' | 'owner';
};
export type AssistantFiling = Exclude<AgentFiling, { kind: 'approval' }>;

/** The My Life personal assistant: same shape as a team member, life domain only. */
export interface AssistantRepository {
  listTasks(filter: { status?: AgentTaskStatus; limit?: number }): Promise<AssistantTask[]>;
  /** Newest first. */
  listMessages(limit: number): Promise<AssistantMessage[]>;
  file(filing: AssistantFiling): Promise<void>;
  setTaskStatus(id: string, status: AgentTaskStatus): Promise<void>;
  postOwnerMessage(body: string): Promise<void>;
}

export interface TeamRepository {
  listTasks(filter: {
    status?: AgentTaskStatus;
    agentKey?: AgentKey;
    limit?: number;
  }): Promise<AgentTask[]>;
  /** Newest first. */
  /** Newest first. `thread` defaults to the direct chats. */
  listMessages(filter: {
    agentKey?: AgentKey;
    thread?: AgentThread;
    limit: number;
  }): Promise<AgentMessage[]>;
  /** Agents write only through here, so every change is attributed to the agent. */
  file(agentKey: AgentKey, filing: AgentFiling): Promise<void>;
  setTaskStatus(id: string, status: AgentTaskStatus): Promise<void>;
  postOwnerMessage(agentKey: AgentKey, body: string, thread?: AgentThread): Promise<void>;
}

/** Photos and videos for posts, in a private bucket the owner alone can reach. */
export interface MediaStore {
  /** A one-time link the browser uploads the file to; null in the sample preview. */
  createUpload(path: string): Promise<{ url: string } | null>;
  /** A short-lived link Instagram can fetch the file from. */
  signedUrl(path: string, seconds: number): Promise<string>;
  remove(path: string): Promise<void>;
}

/** Private copies of the owner's data, one folder per owner. */
export interface BackupStore {
  save(name: string, json: string): Promise<void>;
  /** Newest first. */
  list(): Promise<{ name: string; createdAt: string; bytes: number | null }[]>;
  downloadUrl(name: string): Promise<string>;
  remove(name: string): Promise<void>;
}

/** Turns on the database timer that pings the app to publish due posts. */
export interface SchedulerSetup {
  /** True when the five-minute ping is running. */
  enable(endpoint: string, secretHash: string): Promise<boolean>;
}

export type Repositories = {
  life: LifeRepository;
  /** Generic, validated access to every My Life record type. */
  entities: EntityAccess;
  kouture: KoutureRepository;
  team: TeamRepository;
  assistant: AssistantRepository;
  core: CoreRepository;
  media: MediaStore;
  scheduler: SchedulerSetup;
  backups: BackupStore;
};
