/**
 * Hosted MCP token scopes and hard isolation rules (M7 Spec 04, ADR-0012).
 *
 * Anti-prompt-injection boundary: personal diary/check-in scopes and shared
 * household pantry/recipe scopes are MUTUALLY EXCLUSIVE. A single token may
 * NEVER carry scopes from both families.
 */

export const PERSONAL_MCP_SCOPES = [
  'diary:read',
  'diary:write',
  'checkins:read',
  'checkins:write',
  'experiments:read',
  'experiments:write',
] as const;

export const HOUSEHOLD_MCP_SCOPES = [
  'pantry:read',
  'pantry:write',
  'recipes:read',
  'household:read',
] as const;

export type PersonalMcpScope = (typeof PERSONAL_MCP_SCOPES)[number];
export type HouseholdMcpScope = (typeof HOUSEHOLD_MCP_SCOPES)[number];
export type McpScope = PersonalMcpScope | HouseholdMcpScope;
export type McpScopeFamily = 'personal' | 'household';

const PERSONAL_SET = new Set<string>(PERSONAL_MCP_SCOPES);
const HOUSEHOLD_SET = new Set<string>(HOUSEHOLD_MCP_SCOPES);

export type ValidateScopesResult =
  | { ok: true; family: McpScopeFamily; scopes: McpScope[] }
  | { ok: false; error: 'empty-scopes' | 'invalid-scope' | 'scope-mix-forbidden' };

/**
 * Validates requested hosted MCP scopes and hard-rejects any combination that
 * mixes personal scopes (`diary:*`, `checkins:*`, `experiments:*`) with
 * household scopes (`pantry:*`, `recipes:*`, `household:*`).
 */
export function validateMcpScopes(rawScopes: readonly string[]): ValidateScopesResult {
  if (rawScopes.length === 0) {
    return { ok: false, error: 'empty-scopes' };
  }

  let hasPersonal = false;
  let hasHousehold = false;
  const deduped: McpScope[] = [];
  const seen = new Set<string>();

  for (const raw of rawScopes) {
    const scope = raw.trim();
    if (PERSONAL_SET.has(scope)) {
      hasPersonal = true;
    } else if (HOUSEHOLD_SET.has(scope)) {
      hasHousehold = true;
    } else {
      return { ok: false, error: 'invalid-scope' };
    }
    if (!seen.has(scope)) {
      seen.add(scope);
      const personalMatch = PERSONAL_MCP_SCOPES.find((candidate) => candidate === scope);
      if (personalMatch !== undefined) deduped.push(personalMatch);
      const householdMatch = HOUSEHOLD_MCP_SCOPES.find((candidate) => candidate === scope);
      if (householdMatch !== undefined) deduped.push(householdMatch);
    }
  }

  if (hasPersonal && hasHousehold) {
    return { ok: false, error: 'scope-mix-forbidden' };
  }

  return {
    ok: true,
    family: hasHousehold ? 'household' : 'personal',
    scopes: deduped,
  };
}
