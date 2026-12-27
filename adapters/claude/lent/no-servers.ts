// The SDK can keep a tool server within our process, and wants three things of another package for that. Our tools have a server of their own
// (`runner/mcp.ts`), so it never comes to it, and the package is left out.
const never = () => { throw new Error('This CinderTrack keeps no tool server within the SDK.'); };
export const McpServer = class { constructor() { never(); } };
export const normalizeObjectSchema = never;
export const toJsonSchemaCompat = never;
