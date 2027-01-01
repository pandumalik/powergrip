const CODE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const RESERVED = ['app', 'www', 'api', 'auth', 'admin', 'mail', 'status', 'support', 'billing'];

export function companyAddress(template: string, input: string): string | null {
  const code = input.trim().toLowerCase();
  return CODE.test(code) && !RESERVED.includes(code) ? template.replace('{company}', code) : null;
}

export function currentCompany(template: string, { hostname, origin }: Pick<Location, 'hostname' | 'origin'>): string | null {
  const code = hostname.split('.')[0];
  const address = companyAddress(template, code);
  return address && URL.canParse(address) && new URL(address).origin === origin ? code : null;
}
