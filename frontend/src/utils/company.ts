/** Same rule as additional/create-company-db.sh. Nothing else may reach the address, so a code cannot point to another site. */
const CODE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
/** Subdomains that are not companies. */
const RESERVED = ['app', 'www', 'api', 'auth', 'admin', 'mail', 'status', 'support', 'billing'];

/** Where a company signs in, e.g. `https://acme.example.com` for `https://{company}.example.com`. `null` for an impossible code. */
export function companyAddress(template: string, input: string): string | null {
  const code = input.trim().toLowerCase();
  return CODE.test(code) && !RESERVED.includes(code) ? template.replace('{company}', code) : null;
}

/** The company whose address is open, or `null` on any other address. */
export function currentCompany(template: string, { hostname, origin }: Pick<Location, 'hostname' | 'origin'>): string | null {
  const code = hostname.split('.')[0];
  const address = companyAddress(template, code);
  return address && URL.canParse(address) && new URL(address).origin === origin ? code : null;
}
