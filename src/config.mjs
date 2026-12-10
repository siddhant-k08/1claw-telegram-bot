// Loads and validates the only three credentials allowed in .env. Fails fast.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ConfigError extends Error {}

export function loadConfig(env = process.env) {
  const problems = [];
  const apiKey = env.ONECLAW_API_KEY?.trim();
  const agentId = env.ONECLAW_AGENT_ID?.trim();
  const vaultId = env.VAULT_ID?.trim();

  if (!apiKey) problems.push('ONECLAW_API_KEY is missing (agent key from the 1Claw dashboard, starts with ocv_)');
  else if (!apiKey.startsWith('ocv_')) problems.push('ONECLAW_API_KEY should be an agent key starting with ocv_');

  if (!agentId) problems.push('ONECLAW_AGENT_ID is missing (agent UUID from the 1Claw dashboard)');
  else if (!UUID.test(agentId)) problems.push('ONECLAW_AGENT_ID is not a valid UUID');

  if (!vaultId) problems.push('VAULT_ID is missing (vault UUID from the 1Claw dashboard)');
  else if (!UUID.test(vaultId)) problems.push('VAULT_ID is not a valid UUID');

  if (problems.length) {
    throw new ConfigError(
      `Invalid configuration:\n  - ${problems.join('\n  - ')}\n` +
        'Copy .env.example to .env, fill it in, and start with: npm start',
    );
  }
  return { apiKey, agentId, vaultId };
}
