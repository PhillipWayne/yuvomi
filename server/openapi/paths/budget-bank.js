import { op } from '../helpers.js';

const json = (/** @type {string} */ name) => ({ 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } });
const apiError = (/** @type {string} */ description) => ({ description, content: json('ApiError') });

const ACCESS_PROPERTIES = {
  configured: { type: 'boolean', description: 'Whether a household access is stored.' },
  provider: { type: ['string', 'null'] },
  environment: { type: ['string', 'null'], description: 'The environment the service reports for the application, e.g. `SANDBOX` or `PRODUCTION`.' },
  created_by: { type: ['integer', 'null'], description: 'User who stored the access.' },
  created_at: { type: ['string', 'null'] },
  last_verified_at: { type: ['string', 'null'] },
  unreadable: { type: 'boolean', description: 'The stored access cannot be read with the current `BANK_SECRETS_KEY`; enter it again.' },
  redirect_uri: { type: 'string', description: 'The return address to register with the service: `BASE_URL` (or the address of the call) plus the callback path.' },
  private_accounts: { type: 'integer', description: 'Number of connected accounts that are private (warning before switching the budget to shared, OP-09).' },
};

const SESSION_NOTE = 'Only with a signed-in browser session, not with an API token: `403` with reason `bank_session_required`.';
const BASE = { tag: 'Budget', admin: true };

const SERVICE_REASONS = 'The service failed: `502` `bank_service_unreachable`, `bank_access_invalid`, `bank_institution_unavailable` '
  + 'or `bank_service_error`; rate limited: `429` `bank_service_rate_limited` with `params.retryAfter` when the service sends one.';
const FLOW_ID = { name: 'id', in: 'path', required: true, description: 'Flow id (64 hex characters, also the `state` of the authorization).', schema: { type: 'string', pattern: '^[0-9a-f]{64}$' } };
const FLOW_STATE_REASONS = 'Unknown flow or one of another person: `404` `bank_flow_not_found`; older than 15 minutes: `410` `bank_flow_expired`; '
  + 'the bank has not returned yet: `409` `bank_flow_pending`.';
const ok = (/** @type {string} */ description) => ({ description, content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object' } } } } } });
const UNAUTHORIZED = { $ref: '#/components/responses/Unauthorized' };
const SERVER_ERROR = { $ref: '#/components/responses/InternalServerError' };

const COMPLETE_BODY = {
  type: 'object',
  properties: {
    accounts: {
      type: 'array',
      maxItems: 50,
      description: 'Connecting only: the chosen accounts. Renewing takes no body.',
      items: {
        type: 'object',
        properties: {
          ref: { type: 'string', maxLength: 10, description: '`ref` of an account of `GET /bank/flows/{id}`.' },
          target: {
            type: 'object',
            description: 'Either `{ new_name }` (a new current account) or `{ budget_account_id }` (an own, not archived budget account without a link).',
            properties: {
              new_name: { type: 'string', maxLength: 200 },
              budget_account_id: { type: 'integer' },
            },
          },
          visibility: { type: 'string', enum: ['shared', 'private'], description: '`private` only with separate budgets (FA-006).' },
        },
      },
    },
  },
};

/** The consent flow (B5): banks, start, return, choice, cancel, finish. */
function bankFlowPaths() {
  return {
    '/api/v1/budget/bank/institutions': {
      get: op({
        tag: 'Budget',
        summary: 'Offered banks of the bank data service (write access to the budget)',
        description: `\`data: [{ name, country, sandbox }]\`, only the banks Yuvomi offers, sorted by name, searched with \`q\` (every word, case and accents ignored). No logos of foreign servers. Needs write access to the budget: \`403\` \`module_read_only\`, \`module_access_denied\` or, for an API token without \`budget:write\`, \`bank_write_required\`. No household access: \`409\` \`bank_not_available\`. ${SERVICE_REASONS}`,
        params: [{ name: 'q', in: 'query', required: false, description: 'Search words.', schema: { type: 'string', maxLength: 100 } }],
        responses: {
          200: ok('Offered banks in `data`'),
          401: UNAUTHORIZED,
          403: apiError('No write access to the budget (`module_read_only`, `module_access_denied`, `bank_write_required`).'),
          409: apiError('No household access stored (`bank_not_available`).'),
          429: apiError('`bank_service_rate_limited`.'),
          500: SERVER_ERROR,
          502: apiError('`bank_service_unreachable`, `bank_access_invalid`, `bank_institution_unavailable` or `bank_service_error`.'),
        },
      }),
    },
    '/api/v1/budget/bank/flows': {
      post: op({
        tag: 'Budget',
        summary: 'Start connecting a bank account or renewing a consent',
        stateChanging: true,
        description: `Writes a flow bound to the person and the browser session, valid for 15 minutes, and returns the address of the bank: \`201\` \`data: { flow_id, redirect_to }\`. The browser goes there; the person signs in at the bank only, Yuvomi takes no bank credentials. \`kind: 'connect'\` (default) needs \`institution\` from \`GET /bank/institutions\`; \`kind: 'renew'\` needs \`connection_id\` of an own connection, the bank comes from it. ${SESSION_NOTE} Refusals: \`400\` \`bank_flow_kind_invalid\`, \`bank_institution_invalid\` or \`bank_connection_invalid\`; \`403\` \`bank_not_owner\`; \`404\` \`bank_connection_not_found\`; \`409\` \`bank_not_available\`. ${SERVICE_REASONS}`,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  kind: { type: 'string', enum: ['connect', 'renew'] },
                  institution: { type: 'string', maxLength: 200, description: 'Name of the bank (connect).' },
                  connection_id: { type: 'integer', description: 'Own connection (renew).' },
                },
              },
            },
          },
        },
        responses: {
          201: ok('`data: { flow_id, redirect_to }`'),
          400: apiError('`bank_flow_kind_invalid`, `bank_institution_invalid`, `bank_connection_invalid`, or a body outside the schema.'),
          401: UNAUTHORIZED,
          403: apiError('No browser session (`bank_session_required`) or not the owner of the connection (`bank_not_owner`).'),
          404: apiError('`bank_connection_not_found`.'),
          409: apiError('`bank_not_available`.'),
          429: apiError('`bank_service_rate_limited`.'),
          500: SERVER_ERROR,
          502: apiError('`bank_service_unreachable`, `bank_access_invalid`, `bank_institution_unavailable` or `bank_service_error`.'),
        },
      }),
    },
    '/api/v1/budget/bank/callback': {
      get: op({
        tag: 'Budget',
        summary: 'Return of the browser from the bank (redirect target registered with the service)',
        description: 'Always answers `303`: to `/budget?tab=accounts&bank_flow=<id>` when the flow was accepted and the consent is stored with the flow, else to `/budget?tab=accounts&bank_flow_error=<reason>`. Only a flow the same person started in the same browser session, younger than 15 minutes and not used before is accepted; nothing is created on a refusal. Reasons in the address: `bank_session_required`, `bank_flow_invalid` (unknown or foreign `state`), `bank_flow_used`, `bank_flow_expired`, `bank_authorization_cancelled` (cancelled or refused at the bank), `bank_callback_invalid`, `bank_not_available` and the service reasons `bank_service_unreachable`, `bank_access_invalid`, `bank_institution_unavailable`, `bank_service_rate_limited`, `bank_service_error`.',
        params: [
          { name: 'state', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'code', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'error', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          303: { description: 'Redirect to the budget page with `bank_flow` or `bank_flow_error`.' },
          401: UNAUTHORIZED,
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/bank/flows/{id}': {
      get: op({
        tag: 'Budget',
        summary: 'Accounts of the consent of a flow (only the person who started it)',
        description: `Connecting: \`data: { flow_id, kind: 'connect', institution, expires_at, valid_until, budget_mode, private_allowed, accounts: [{ ref, name, iban_last4, currency, selectable, reason? }], budget_accounts: [{ id, name, type }] }\`. Only euro current accounts with an IBAN that are not linked yet are selectable; \`reason\` is \`bank_account_no_iban\`, \`bank_account_currency\`, \`bank_account_not_current\` or \`bank_account_already_linked\`. \`budget_accounts\` are the own, not archived budget accounts without a link. Renewing: \`data: { flow_id, kind: 'renew', connection_id, institution, expires_at, valid_until, accounts: [{ account_id, name, iban_last4, granted }] }\`, one entry per linked account of the connection. The IBAN is only shown with its last four characters. ${FLOW_STATE_REASONS}`,
        params: [FLOW_ID],
        responses: {
          200: ok('The flow in `data`'),
          400: { $ref: '#/components/responses/BadRequest' },
          401: UNAUTHORIZED,
          404: apiError('`bank_flow_not_found`.'),
          409: apiError('`bank_flow_pending`.'),
          410: apiError('`bank_flow_expired`.'),
          500: SERVER_ERROR,
        },
      }),
      delete: op({
        tag: 'Budget',
        summary: 'Cancel a flow and delete its consent at the service',
        stateChanging: true,
        description: '`data: { cancelled: true, revoked }`. Deletes the flow; a consent the bank already granted for it is revoked at the service (best effort, `revoked`). Nothing stays behind: no connection, no account, no booking. Unknown flow or one of another person: `404` `bank_flow_not_found`.',
        params: [FLOW_ID],
        responses: {
          200: ok('`data: { cancelled, revoked }`'),
          400: { $ref: '#/components/responses/BadRequest' },
          401: UNAUTHORIZED,
          404: apiError('`bank_flow_not_found`.'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/bank/flows/{id}/complete': {
      post: op({
        tag: 'Budget',
        summary: 'Finish connecting (chosen accounts) or renewing',
        stateChanging: true,
        description: `Connecting: writes connection, the chosen linked accounts and new current accounts in one transaction and starts the first import: \`data: { connection_id, account_ids, job_id }\` (poll \`GET /bank/sync/{jobId}\`). Only the chosen accounts are stored. Refusals: \`400\` \`bank_accounts_required\`, \`bank_account_ref_invalid\`, \`bank_account_not_selectable\` (with \`params.reason\`), \`bank_visibility_invalid\`, \`bank_target_invalid\`, \`bank_private_requires_personal_mode\` (private in the shared budget mode); \`409\` \`bank_account_already_linked\`. Renewing (no body): the linked accounts of the connection are found again by their IBAN and get the new consent; accounts not granted again are marked "not granted": \`data: { connection_id, renewed: [id], not_granted: [id] }\`. Bookings, last fetch, target and visibility stay. The old consent is revoked at the service (best effort). No account found again: the connection stays unchanged, the new consent is revoked, \`409\` \`bank_renew_no_accounts\`. Connection gone or of another person: \`404\` \`bank_connection_not_found\`, \`403\` \`bank_not_owner\`. ${FLOW_STATE_REASONS}`,
        params: [FLOW_ID],
        requestBody: { content: { 'application/json': { schema: COMPLETE_BODY } } },
        responses: {
          200: ok('Connecting: `data: { connection_id, account_ids, job_id }`; renewing: `data: { connection_id, renewed, not_granted }`'),
          400: apiError('`bank_accounts_required`, `bank_account_ref_invalid`, `bank_account_not_selectable`, `bank_visibility_invalid`, `bank_target_invalid`, `bank_private_requires_personal_mode`, or a body outside the schema.'),
          401: UNAUTHORIZED,
          403: apiError('`bank_not_owner`.'),
          404: apiError('`bank_flow_not_found` or `bank_connection_not_found`.'),
          409: apiError('`bank_flow_pending`, `bank_account_already_linked` or `bank_renew_no_accounts`.'),
          410: apiError('`bank_flow_expired`.'),
          500: SERVER_ERROR,
        },
      }),
    },
  };
}

const BANK_ACCOUNT_ID = { name: 'id', in: 'path', required: true, description: 'Linked account (`budget_bank_accounts.id`, `accounts[].id` of `GET /bank/connections`).', schema: { type: 'integer', minimum: 1 } };
const OWNER_REASONS = 'Not a positive integer: `400` `bank_account_invalid`; unknown: `404` `bank_account_not_found`; another person\'s account, administrators included: `403` `bank_not_owner`.';

const RULE_ID = { name: 'id', in: 'path', required: true, description: 'Rule id (positive integer).', schema: { type: 'string' } };
const RULE_REASONS = 'A refused input is `400` with a `reason` and `params.field` naming the field: `bank_rule_term_invalid` (`term`, 2 to 100 characters after trimming), `bank_rule_field_invalid` (`field`), `bank_rule_category_invalid` (`category`, an existing expense or income category) or `bank_rule_subcategory_invalid` (`subcategory`, one of that category). Unknown rule or one of another person, administrators included: `404` `bank_rule_not_found`.';
const RULE_BODY = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          term: { type: 'string', description: 'Search term, 2 to 100 characters; matches when contained in the field, case-insensitive.' },
          field: { type: 'string', description: '`merchant`, `remittance` or `both`.' },
          category: { type: 'string', description: 'Key of an existing expense or income category.' },
          subcategory: { type: ['string', 'null'], description: 'Optional key of a subcategory of `category`.' },
        },
      },
    },
  },
};
const RULE_FIELDS = '`{ id, term, field, category, subcategory, sort_order, valid, created_at, updated_at }`; `valid` is false when the category (or the subcategory) was deleted: such a rule stays in the list but is skipped on fetch and by apply';

/** Categorisation rules (B9): the own rules only (FA-012, FA-014, NFA-012). */
function bankRulePaths() {
  return {
    '/api/v1/budget/bank/rules': {
      get: op({
        tag: 'Budget',
        summary: 'The own categorisation rules in list order',
        description: `\`data: [${RULE_FIELDS}]\`. Only the rules of the caller. Needs write access to the budget (\`403\` \`module_read_only\`, \`module_access_denied\`, \`bank_write_required\`).`,
        responses: { 200: ok('The own rules in `data`'), 401: UNAUTHORIZED, 403: apiError('No write access to the budget.'), 500: SERVER_ERROR },
      }),
      post: op({
        tag: 'Budget',
        summary: 'Create a rule at the end of the list',
        stateChanging: true,
        description: `\`201\` \`data: { ...rule, unassigned_matches }\` with the rule as in the list; \`unassigned_matches\` counts the caller's own bank bookings in \`__unassigned__\` without a hand-chosen category that the rule matches (offer \`POST .../apply\`). ${RULE_REASONS}`,
        requestBody: RULE_BODY,
        responses: {
          201: ok('The rule and `unassigned_matches` in `data`'),
          400: apiError('A field is refused (see description).'),
          401: UNAUTHORIZED,
          403: apiError('No write access to the budget.'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/bank/rules/order': {
      put: op({
        tag: 'Budget',
        summary: 'Set the order of the own rules',
        stateChanging: true,
        description: 'Body `{ ids: [..] }` names every own rule exactly once, first = highest priority; the next fetch uses the new order (the first matching rule wins). Anything else: `400` `bank_rule_order_invalid` with `params.field` `ids`. `data` is the list in the new order.',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { ids: { type: 'array', maxItems: 10000, items: { type: 'integer' } } } } } } },
        responses: { 200: ok('The rules in the new order in `data`'), 400: apiError('`bank_rule_order_invalid`.'), 401: UNAUTHORIZED, 403: apiError('No write access to the budget.'), 500: SERVER_ERROR },
      }),
    },
    '/api/v1/budget/bank/rules/{id}': {
      put: op({
        tag: 'Budget',
        summary: 'Change an own rule',
        stateChanging: true,
        description: `Replaces term, field, category and subcategory; the position stays. \`data: { ...rule, unassigned_matches }\` as when creating. Bookings already set keep their category. ${RULE_REASONS}`,
        params: [RULE_ID],
        requestBody: RULE_BODY,
        responses: { 200: ok('The rule and `unassigned_matches` in `data`'), 400: apiError('A field is refused.'), 401: UNAUTHORIZED, 403: apiError('No write access to the budget.'), 404: apiError('`bank_rule_not_found`.'), 500: SERVER_ERROR },
      }),
      delete: op({
        tag: 'Budget',
        summary: 'Delete an own rule',
        stateChanging: true,
        description: 'Bookings the rule has set stay in their category. `data: { deleted: true }`. Unknown rule or one of another person: `404` `bank_rule_not_found`.',
        params: [RULE_ID],
        responses: { 200: ok('`data: { deleted: true }`'), 401: UNAUTHORIZED, 403: apiError('No write access to the budget.'), 404: apiError('`bank_rule_not_found`.'), 500: SERVER_ERROR },
      }),
    },
    '/api/v1/budget/bank/rules/{id}/apply': {
      post: op({
        tag: 'Budget',
        summary: 'Apply an own rule to the own unassigned bookings',
        stateChanging: true,
        description: 'Sets category, subcategory and `rule_id` of the caller\'s own bank bookings that are in `__unassigned__`, have `category_manual = 0` and match the rule. Every other booking stays as it is. `data: { applied }`. A rule whose category was deleted: `409` `bank_rule_invalid`. Unknown rule or one of another person: `404` `bank_rule_not_found`.',
        params: [RULE_ID],
        responses: { 200: ok('`data: { applied }`'), 401: UNAUTHORIZED, 403: apiError('No write access to the budget.'), 404: apiError('`bank_rule_not_found`.'), 409: apiError('`bank_rule_invalid`.'), 500: SERVER_ERROR },
      }),
    },
  };
}

/** Managing the own connections (B6) and undoing a match (FA-017). */
function bankConnectionPaths() {
  return {
    '/api/v1/budget/bank/connections': {
      get: op({
        tag: 'Budget',
        summary: 'The own bank connections with their accounts and states (write access to the budget)',
        description: '`data: [{ id, institution, country, consent_granted_at, consent_valid_until, valid_until_date, revoked_at, created_at, state, accounts: [{ id, name, iban_last4, budget_account_id, budget_account_name, visibility, state, last_sync_at, oldest_booking_date, imported_count, bank_balance, bank_balance_at, balance, balance_difference }] }]`. Only the connections of the caller; another person\'s never appear. `state` of a connection: `revoked` (reported by the service), `expired` (last day before today), `expiring` (at most 7 days left) or `active`; days in the time zone of the household, `valid_until_date` is the last day. An account has the state of its connection, or `not_granted` when the last renewal did not grant it again (no fetch; renew or disconnect). `balance` is the balance in Yuvomi (booked bookings up to today), `balance_difference` the bank\'s balance of the last fetch minus it, `null` without a balance from the bank. The IBAN is only shown with its last four characters. Needs write access to the budget: `403` `module_read_only`, `module_access_denied` or, for an API token without `budget:write`, `bank_write_required`.',
        responses: {
          200: ok('The own connections in `data`'),
          401: UNAUTHORIZED,
          403: apiError('No write access to the budget (`module_read_only`, `module_access_denied`, `bank_write_required`).'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/bank/accounts/{id}': {
      patch: op({
        tag: 'Budget',
        summary: 'Change the visibility of a linked account and of all its bookings (owner only)',
        stateChanging: true,
        description: `In one transaction: the linked account gets \`visibility\`, and every booking the register gives to its budget account is rewritten. Bookings of the owner (created and matched) become \`shared\` (shared) or \`shared_amount\` (private, "amount only"). Matched bookings of other people keep visibility, title, category, note and receipts, but lose the bank's merchant and remittance on \`private\` and get them back on \`shared\`. \`data: { updated_entries }\`. \`private\` only with separate budgets: \`400\` \`bank_private_requires_personal_mode\`; another value: \`400\` \`bank_visibility_invalid\`. ${OWNER_REASONS}`,
        params: [BANK_ACCOUNT_ID],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['visibility'], properties: { visibility: { type: 'string', enum: ['shared', 'private'] } } } } },
        },
        responses: {
          200: ok('`data: { updated_entries }`'),
          400: apiError('`bank_visibility_invalid`, `bank_private_requires_personal_mode`, `bank_account_invalid`, or a body outside the schema.'),
          401: UNAUTHORIZED,
          403: apiError('`bank_not_owner`.'),
          404: apiError('`bank_account_not_found`.'),
          500: SERVER_ERROR,
        },
      }),
      delete: op({
        tag: 'Budget',
        summary: 'Disconnect a linked account (owner only)',
        stateChanging: true,
        description: `Deletes the linked account with its account id, IBAN and balance at once; Yuvomi never fetches it again. The service revokes consents only as a whole: with further accounts on the same connection the consent stays for them (\`revoked_consent: false\`); the last account first revokes the consent at the service (best effort) and then removes the connection too. Bookings, the budget account and the mark "connection removed" stay; connecting the same account again creates no double bookings. \`data: { revoked_consent, connection_removed }\`. ${OWNER_REASONS}`,
        params: [BANK_ACCOUNT_ID],
        responses: {
          200: ok('`data: { revoked_consent, connection_removed }`'),
          400: apiError('`bank_account_invalid`.'),
          401: UNAUTHORIZED,
          403: apiError('`bank_not_owner`.'),
          404: apiError('`bank_account_not_found`.'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/bank/accounts/{id}/align-balance': {
      post: op({
        tag: 'Budget',
        summary: 'Align the starting balance with the balance of the bank (owner only)',
        stateChanging: true,
        description: `On confirmation the starting balance of the budget account is set so its balance (booked bookings up to today) equals the balance the bank reported with the last fetch. \`data: { account_id, budget_account_id, starting_balance, balance, bank_balance }\`. No balance from the bank: \`409\` \`bank_balance_unavailable\`, nothing changes. ${OWNER_REASONS}`,
        params: [BANK_ACCOUNT_ID],
        responses: {
          200: ok('`data: { account_id, budget_account_id, starting_balance, balance, bank_balance }`'),
          400: apiError('`bank_account_invalid`.'),
          401: UNAUTHORIZED,
          403: apiError('`bank_not_owner`.'),
          404: apiError('`bank_account_not_found`.'),
          409: apiError('`bank_balance_unavailable`.'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/bank/entries/{id}/unmatch': {
      post: op({
        tag: 'Budget',
        summary: 'Undo the automatic match of a booking with a bank transaction',
        stateChanging: true,
        description: 'For whoever may edit the booking. The booking gets back its state before the match (day, booked or expected, visibility) without the bank\'s merchant and remittance; a subscription payment the match renewed is taken back. The bank transaction becomes a booking of its own (origin bank) with the owner and the current visibility of the linked account, and a later fetch neither creates it again nor matches it with the same booking. `data: { entry, created }`, both masked like every booking (no `bank_match_prev`, only `bank_matched`). Unknown booking: `404` `bank_entry_not_found`; not editable: `403` `bank_entry_not_editable`; not matched: `409` `bank_entry_not_matched`; the subscription changed since the match, or the match can no longer be traced: `409` `bank_unmatch_stale`, nothing changes.',
        params: [{ name: 'id', in: 'path', required: true, description: 'Booking id.', schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: ok('`data: { entry, created }`'),
          400: { $ref: '#/components/responses/BadRequest' },
          401: UNAUTHORIZED,
          403: apiError('`bank_entry_not_editable`.'),
          404: apiError('`bank_entry_not_found`.'),
          409: apiError('`bank_entry_not_matched` or `bank_unmatch_stale`.'),
          500: SERVER_ERROR,
        },
      }),
    },
  };
}

const LIMIT_CATEGORY = { name: 'category', in: 'path', required: true, description: 'Key of an expense category.', schema: { type: 'string', maxLength: 200 } };
const PERSONAL_MODE_REASON = 'Only with separate budgets: with a shared budget personal limits are not offered, `409` `budget_limit_personal_mode_required`.';
const LIMIT_WRITE_RIGHT = 'Only the own limits; nobody else, administrators included, sees or changes them. Needs write access to the budget: `403` `module_read_only`, `module_access_denied` or, for an API token without `budget:write`, `bank_write_required`.';
const LIMIT_NOTICE_FIELDS = '`{ kind: household|personal, category, month, limit, spent, over_by }`';

/** Personal limits and notices (B10): FA-019, FA-020, FA-021, FA-022. */
function budgetLimitPaths() {
  return {
    '/api/v1/budget/limits/personal': {
      get: op({
        tag: 'Budget',
        summary: 'The own personal spending limits with their state in the current month',
        description: `\`data: { month, limits: [{ category, amount, spent, remaining, ratio, over, dismissed }] }\`. \`spent\` sums the expenses of the current month (time zone of the household) on the caller's own private linked bank accounts; bookings on shared accounts and bookings of other people do not count. \`dismissed\` says the caller hid the notice of this limit for the month. ${PERSONAL_MODE_REASON} ${LIMIT_WRITE_RIGHT}`,
        responses: {
          200: ok('`data: { month, limits }`'),
          401: UNAUTHORIZED,
          403: apiError('No write access to the budget (`module_read_only`, `module_access_denied`, `bank_write_required`).'),
          409: apiError('`budget_limit_personal_mode_required`.'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/limits/personal/{category}': {
      put: op({
        tag: 'Budget',
        summary: 'Set an own personal limit for an expense category',
        stateChanging: true,
        description: `Body \`{ amount }\` in euros, greater than 0, rounded to cents; one limit per person and category, a second PUT replaces it. \`data: { category, amount }\`. Not an expense category: \`400\` \`budget_limit_category_invalid\` with \`params.field\` \`category\`; amount not greater than 0: \`400\` \`budget_limit_amount_invalid\` with \`params.field\` \`amount\`. ${PERSONAL_MODE_REASON} ${LIMIT_WRITE_RIGHT}`,
        params: [LIMIT_CATEGORY],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['amount'], properties: { amount: { type: 'number', description: 'Monthly limit in euros, greater than 0.' } } } } } },
        responses: {
          200: ok('`data: { category, amount }`'),
          400: apiError('`budget_limit_category_invalid`, `budget_limit_amount_invalid`, or a body outside the schema.'),
          401: UNAUTHORIZED,
          403: apiError('No write access to the budget.'),
          409: apiError('`budget_limit_personal_mode_required`.'),
          500: SERVER_ERROR,
        },
      }),
      delete: op({
        tag: 'Budget',
        summary: 'Delete an own personal limit',
        stateChanging: true,
        description: `\`data: { deleted: true }\`. No own limit for the category: \`404\` \`budget_limit_not_found\`. ${PERSONAL_MODE_REASON} ${LIMIT_WRITE_RIGHT}`,
        params: [LIMIT_CATEGORY],
        responses: {
          200: ok('`data: { deleted: true }`'),
          401: UNAUTHORIZED,
          403: apiError('No write access to the budget.'),
          404: apiError('`budget_limit_not_found`.'),
          409: apiError('`budget_limit_personal_mode_required`.'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/limits/notices': {
      get: op({
        tag: 'Budget',
        summary: 'The notices of the caller: exceeded limits and consents that run out',
        description: `\`data: { month, limits: [${LIMIT_NOTICE_FIELDS}], consents: [{ kind: consent, connection_id, institution, state: expiring|expired|revoked, valid_until_date, accounts: [{ id, name }] }] }\`, computed when read, never stored. \`household\`: a category of the monthly plan whose expenses in the current month (time zone of the household) exceed the planned amount, one per category, with the caller's own state - with separate budgets the shared bookings of all plus the caller's own private ones, never another person's private bookings. \`personal\`: an own personal limit exceeded by the expenses on the own private linked accounts (separate budgets only). Notices the caller hid for the month are left out. \`consents\`: the caller's own connections whose consent ends within 7 days, has ended or was revoked; \`valid_until_date\` is its last day. Read access to the budget is enough.`,
        responses: {
          200: ok('`data: { month, limits, consents }`'),
          401: UNAUTHORIZED,
          403: apiError('No access to the budget (`module_access_denied`).'),
          500: SERVER_ERROR,
        },
      }),
    },
    '/api/v1/budget/limits/notices/dismiss': {
      post: op({
        tag: 'Budget',
        summary: 'Hide a limit notice for the caller in the current month',
        stateChanging: true,
        description: 'Body `{ kind: household|personal, category }`. Hides the notice only for the caller and only in the current month (time zone of the household); other people keep seeing their own notice, and next month the check starts again. Stored hidden notices of earlier months are deleted in the same step. `data: { kind, category, month }`. Another kind: `400` `budget_notice_kind_invalid` (`params.field` `kind`); not an expense category: `400` `budget_notice_category_invalid` (`params.field` `category`); `personal` with a shared budget: `409` `budget_limit_personal_mode_required`. Read access to the budget is enough.',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['kind', 'category'], properties: { kind: { type: 'string', description: '`household` or `personal`.' }, category: { type: 'string', maxLength: 200 } } } } } },
        responses: {
          200: ok('`data: { kind, category, month }`'),
          400: apiError('`budget_notice_kind_invalid`, `budget_notice_category_invalid`, or a body outside the schema.'),
          401: UNAUTHORIZED,
          403: apiError('No access to the budget (`module_access_denied`).'),
          409: apiError('`budget_limit_personal_mode_required`.'),
          500: SERVER_ERROR,
        },
      }),
    },
  };
}

export function budgetBankPaths() {
  return {
    '/api/v1/budget/bank/access': {
      get: op({
        ...BASE,
        summary: 'Get the household access to the bank data service (metadata only)',
        description: 'Returns only metadata: whether an access is stored, by whom and since when, the last check, the return address and the number of private connected accounts. The application id and the private key are never returned.',
        responses: {
          200: { description: 'Access metadata in `data`', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: ACCESS_PROPERTIES } } } } } },
          401: { $ref: '#/components/responses/Unauthorized' },
          500: { $ref: '#/components/responses/InternalServerError' },
        },
      }),
      put: op({
        ...BASE,
        summary: 'Check and store (or replace) the household access to the bank data service',
        stateChanging: true,
        description: `The access is checked with the service first; only a working access is stored, encrypted. ${SESSION_NOTE} A refused access: \`400\` with reason \`bank_access_rejected\` and \`params.field\` (\`application_id\` or \`private_key\`). The service cannot be reached: \`502\` \`bank_service_unreachable\` or \`bank_service_error\`; rate limited: \`429\` \`bank_service_rate_limited\`.`,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  application_id: { type: 'string', description: 'Application id of the service.' },
                  private_key: { type: 'string', description: 'Private key (PEM) of the application.' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Stored; access metadata in `data` plus `redirect_registered`' },
          400: apiError('Refused access: reason `bank_access_rejected` with `params.field`, or a body outside the schema.'),
          401: { $ref: '#/components/responses/Unauthorized' },
          403: apiError('Not an administrator, or no browser session (`bank_session_required`).'),
          429: apiError('The service limits the requests: `bank_service_rate_limited`.'),
          500: { $ref: '#/components/responses/InternalServerError' },
          502: apiError('The service could not be asked: `bank_service_unreachable` or `bank_service_error`.'),
        },
      }),
      delete: op({
        ...BASE,
        summary: 'Remove the household access and delete all bank connections',
        stateChanging: true,
        description: `Revokes every session at the service (best effort) and deletes all connections with their linked accounts; booked entries stay. ${SESSION_NOTE}`,
        responses: {
          200: { description: '`data: { removed, connections_removed }`' },
          401: { $ref: '#/components/responses/Unauthorized' },
          403: apiError('Not an administrator, or no browser session (`bank_session_required`).'),
          500: { $ref: '#/components/responses/InternalServerError' },
        },
      }),
    },
    '/api/v1/budget/bank/sync': {
      post: op({
        tag: 'Budget',
        summary: 'Start a fetch of bank transactions (owner only)',
        stateChanging: true,
        description: `Fetches only when asked; there is no schedule. Without \`account_id\` all accounts of the caller are fetched, otherwise one. Answers at once with \`202\` and the job id; a running job of the same person is returned instead of a second one. Not the owner: \`403\` \`bank_not_owner\`. One account that cannot be fetched: \`409\` \`bank_consent_expired\` or \`bank_account_not_granted\` (with all accounts the same reasons are the result of that account).`,
        requestBody: {
          content: { 'application/json': { schema: { type: 'object', properties: { account_id: { type: 'integer', description: 'Linked account (budget_bank_accounts.id); omit for all own accounts.' } } } } },
        },
        responses: {
          202: { description: '`data: { job_id }`', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { job_id: { type: 'string' } } } } } } } },
          400: apiError('`account_id` is not a positive integer (`bank_account_invalid`).'),
          401: { $ref: '#/components/responses/Unauthorized' },
          403: apiError('Not the owner (`bank_not_owner`) or no browser session (`bank_session_required`).'),
          404: apiError('No such account (`bank_account_not_found`) or no accounts (`bank_no_accounts`).'),
          409: apiError('`bank_consent_expired` or `bank_account_not_granted`.'),
          500: { $ref: '#/components/responses/InternalServerError' },
        },
      }),
    },
    '/api/v1/budget/bank/sync/{jobId}': {
      get: op({
        tag: 'Budget',
        summary: 'Progress and result of a fetch (only the person who started it)',
        description: '`data: { job_id, status: running|done, started_at, finished_at, accounts: [{ account_id, budget_account_id, name, status: waiting|running|done|error, created, matched, unassigned, from, to, balance_gap, error: { reason, retryAfter? } | null }], summary, notices }`. `balance_gap` is the bank balance minus the balance in Yuvomi after the import (FA-004), null without a bank balance or when the starting balance was just set from it. `notices` lists, once the job is done, the limit notices of the person who started it with their own state, as `limits` of `GET /limits/notices` (`[{ kind: household|personal, category, month, limit, spent, over_by }]`); hidden notices are left out, and it is empty while the job runs. Per account `error.reason` is one of `bank_consent_expired`, `bank_account_not_granted`, `bank_service_unreachable`, `bank_access_invalid`, `bank_service_rate_limited` (with `retryAfter` when the service sends one), `bank_institution_unavailable`, `bank_service_error`, `bank_account_missing`, `bank_import_failed`, `bank_restore_in_progress`. Poll about once a second. Jobs live in memory and are gone after a restart.',
        params: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Job state in `data`' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: apiError('Unknown job, or started by someone else (`bank_sync_not_found`).'),
          500: { $ref: '#/components/responses/InternalServerError' },
        },
      }),
    },
    ...bankFlowPaths(),
    ...bankConnectionPaths(),
    ...bankRulePaths(),
    ...budgetLimitPaths(),
    '/api/v1/budget/bank/status': {
      get: op({
        tag: 'Budget',
        summary: 'Whether the bank integration is available',
        description: '`data: { available, budget_mode, can_connect, private_allowed }`. Without a stored access `available` is false and the budget works as before.',
      }),
    },
  };
}
