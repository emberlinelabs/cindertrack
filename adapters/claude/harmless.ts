/** Of a project's settings: how Claude talks, what it leaves out, what it may not do. By itself, for other agents read that file too. */
export const harmless = [
  '$schema', 'model', 'effortLevel', 'language', 'outputStyle', 'alwaysThinkingEnabled', 'attribution', 'includeCoAuthoredBy', 'companyAnnouncements', 'plansDirectory',
  'respectGitignore', 'spinnerTipsEnabled', 'spinnerVerbs', 'skillOverrides', 'disabledMcpjsonServers', 'permissions.deny', 'permissions.ask', 'permissions.disableBypassPermissionsMode',
  // They only agree to servers of `.mcp.json`, and each of those counts by itself.
  'enableAllProjectMcpServers', 'enabledMcpjsonServers',
];
