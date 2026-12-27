/**
 * Types of the budget page: the rows the budget API answers with and the page state.
 * Rows follow the answers of server/routes/budget/ (operations in server/openapi/paths/budget.js);
 * the fields the page reads are named, the rest stays open.
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 */

import type { renderBody } from './views/body.ts';
import type { openEntryReadView } from './dialogs/entry-read.ts';

/** A booking of the month or of the ledger search (GET /budget, /budget/search). */
export interface BudgetEntry {
  id: number | string;
  title: string;
  amount: number;
  category: string;
  subcategory?: string | null;
  date: string;
  account_id?: number | null;
  is_recurring?: number | boolean;
  is_pending?: number | boolean;
  confirmed_at?: string | null;
  /** The next due day at the time of the confirmation (#3489). */
  covers_until?: string | null;
  /** The due day of an occurrence whose date was moved (#3489). */
  due_date?: string | null;
  recurrence_parent_id?: number | null;
  recurrence_virtual?: number | boolean;
  recurrence_interval?: string | null;
  recurrence_interval_count?: number | null;
  recurrence_full_amount?: number | null;
  recurrence_confirm?: number | boolean;
  /** End of the series, on its first entry only (#1742). */
  series_end_date?: string | null;
  transfer_entry_id?: number | null;
  loan_id?: number | null;
  loan_payment_id?: number | null;
  visibility?: string;
  details_hidden?: number | boolean;
  responsible_users?: Array<{ id: number; [key: string]: any }> | null;
  attachments?: any[];
  [key: string]: any;
}

/** An account with its balance (GET /budget/accounts). */
export interface BudgetAccount {
  id: number;
  name: string;
  type: string;
  color?: string | null;
  currency?: string | null;
  starting_balance?: number;
  current_balance?: number;
  credit_limit?: number | null;
  credit_bank?: string | null;
  archived?: number | boolean;
  entry_count?: number;
  /** The bank link of the account (B13): for every viewer, `is_owner` only for the person who linked it. */
  bank?: BudgetAccountBank;
  [key: string]: any;
}

/** `bank` of an account (GET /budget/accounts). */
interface BudgetAccountBank {
  linked: boolean;
  last_sync_at: string | null;
  is_owner: boolean;
  disconnected: boolean;
}

/** GET /budget/bank/status: is the bank integration there, and may accounts be private (FA-001, FA-006). */
export interface BudgetBankStatus {
  available: boolean;
  budget_mode?: string;
  can_connect?: boolean;
  private_allowed?: boolean;
}

/** State of a consent or of a linked account (GET /budget/bank/connections, FA-022). */
export type BankConnectionState = 'active' | 'expiring' | 'expired' | 'revoked' | 'not_granted';

/** A linked bank account of an own connection. */
export interface BankConnectionAccount {
  id: number;
  name: string | null;
  iban_last4: string | null;
  budget_account_id: number;
  budget_account_name: string;
  visibility: string;
  state: BankConnectionState;
  last_sync_at: string | null;
  oldest_booking_date: string | null;
  imported_count: number;
  bank_balance: number | null;
  balance_difference: number | null;
}

/** An own connection with its accounts (GET /budget/bank/connections). */
export interface BankConnection {
  id: number;
  institution: string;
  valid_until_date: string;
  state: Exclude<BankConnectionState, 'not_granted'>;
  accounts: BankConnectionAccount[];
}

/** One installment of a loan. */
export interface LoanPayment {
  id: number;
  amount: number;
  paid_date?: string | null;
  installment_number?: number | null;
  budget_entry_id?: number | null;
  [key: string]: any;
}

/** A loan with its figures (GET /budget/loans). */
export interface BudgetLoan {
  id: number;
  title: string;
  direction?: string;
  borrower?: string | null;
  currency?: string | null;
  total_amount: number;
  installment_amount?: number;
  installment_count?: number | null;
  payments?: LoanPayment[];
  status?: string;
  [key: string]: any;
}

/** The answer of GET /budget/loans. */
export interface BudgetLoans {
  loans: BudgetLoan[];
  summary: { active_count: number; remaining_amount: number; remaining_installments: number; [key: string]: any };
  [key: string]: any;
}

/** The month figures (GET /budget/summary); open, the page reads them by name. */
export type BudgetSummary = Record<string, any>;

/** The categories of the household (GET /budget/meta). */
interface BudgetMeta {
  expenseCategories: string[];
  incomeCategories: string[];
  subcategories: Record<string, any>;
  [key: string]: any;
}

/** A household member for the responsible picker (#1057). */
export interface BudgetMember {
  id: number;
  display_name?: string;
  [key: string]: any;
}

/** The page state (state.ts `state`). */
export interface BudgetPageState {
  month: string;
  entries: BudgetEntry[];
  loadError: any;
  summary: BudgetSummary | null;
  prevSummary: BudgetSummary | null;
  loans: BudgetLoans;
  accounts: BudgetAccount[];
  /** null until GET /budget/bank/status answered, or when it failed: then nothing about banks is offered. */
  bankStatus: BudgetBankStatus | null;
  /** The own connections (B14, FA-022); null until loaded or when loading failed (see bankConnectionsFailed). */
  bankConnections: BankConnection[] | null;
  bankConnectionsFailed: boolean;
  netWorth: number;
  netWorthInfo: { approx: boolean; ratesAt: string | null; byCurrency: any[] };
  accountFilterId: number | null;
  accountFilterFrom: string | null;
  accountsShowArchived: boolean;
  categoryFilter: string | null;
  subcategoryFilter: { category: string; key: string } | null;
  /** Händler der Liste (B14): ein Name oder `__none__`; null = alle. */
  merchantFilter: string | null;
  /** Herkunft der Liste (B14, FA-018): selbst erfasst oder von der Bank; null = alle. */
  originFilter: 'manual' | 'bank' | null;
  activeTab: string;
  loanFilterId: number | null;
  loanStatusFilter: string;
  loanSort: string | null;
  ledgerSort: string | null;
  currency: string;
  budgetMode: string;
  members: BudgetMember[];
  responsibleFilterId: number | string | null;
  groupByResponsible: boolean;
  scope: string;
  expensesOnly: boolean;
  categoriesExpanded: boolean;
  plannedExpandedMonth: string | null;
  balanceExpanded: boolean;
  loanPaymentsExpanded: boolean;
  meta: BudgetMeta;
  metaError: any;
  range: string;
  reportAnchor: string;
  reportPeriod: string;
  reportRangeFrom: string | null;
  reportRangeTo: string | null;
  ledgerQuery: string;
  ledgerResults: BudgetEntry[] | null;
  ledgerTruncated: boolean;
  ledgerError: any;
  [key: string]: any;
}

/** The former module lets of budget.js (state.ts `budgetMod`). */
export interface BudgetModuleState {
  _ledgerSeq: number;
  _monthInFlight: string | null;
  _container: HTMLElement | null;
  _user: any;
  _tablist: any;
  _scopeTablist: any;
  _asideFit: ResizeObserver | null;
  _headFit: ResizeObserver | null;
}

/** The calls from a lower part up into a higher one (state.ts `budgetHooks`, set by index.ts). */
export interface BudgetHooks {
  renderBody: typeof renderBody | null;
  openEntryReadView: typeof openEntryReadView | null;
}
