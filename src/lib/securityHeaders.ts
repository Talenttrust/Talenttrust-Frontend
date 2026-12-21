import securityHeadersCjs from '../../security-headers.cjs';

export interface SecurityHeader {
  key: string;
  value: string;
}

const adapter = securityHeadersCjs as {
  themeScript: string;
  themeScriptHash: string;
  contentSecurityPolicy: (nodeEnv?: string) => string;
  securityHeaders: (nodeEnv?: string) => SecurityHeader[];
};

export const themeScript: string = adapter.themeScript;
export const THEME_SCRIPT_HASH: string = adapter.themeScriptHash;

export function contentSecurityPolicy(
  nodeEnv: string = process.env.NODE_ENV ?? 'production',
): string {
  return adapter.contentSecurityPolicy(nodeEnv);
}

export function securityHeaders(
  nodeEnv: string = process.env.NODE_ENV ?? 'production',
): SecurityHeader[] {
  return adapter.securityHeaders(nodeEnv);
}
