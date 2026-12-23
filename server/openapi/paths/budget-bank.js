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
        description: '`data: { job_id, status: running|done, started_at, finished_at, accounts: [{ account_id, status: waiting|running|done|error, created, matched, unassigned, from, to, error: { reason, retryAfter? } | null }], summary }`. Poll about once a second. Jobs live in memory and are gone after a restart.',
        params: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Job state in `data`' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: apiError('Unknown job, or started by someone else (`bank_sync_not_found`).'),
          500: { $ref: '#/components/responses/InternalServerError' },
        },
      }),
    },
    '/api/v1/budget/bank/status': {
      get: op({
        tag: 'Budget',
        summary: 'Whether the bank integration is available',
        description: '`data: { available, budget_mode, can_connect, private_allowed }`. Without a stored access `available` is false and the budget works as before.',
      }),
    },
  };
}
