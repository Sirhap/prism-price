export interface IntegrationShopInput {
  shop_name?: string;
  description?: string;
  shop_url?: string;
  canonical_url?: string;
  submitted_integration_code?: string;
}
export interface IntegrationCodeOptions {
  /** 店铺所属平台域名，用于排除其它平台的分销码。 */
  ownHosts?: string[];
}
export function extractIntegrationCodes(...args: Array<string | undefined | IntegrationCodeOptions>): string[];
export function normalizeIntegrationShopUrl(value: unknown): string;
export function resolveIntegrationCodes(shop: IntegrationShopInput): { codes: string[]; source: "public" | "submitted" | "manual" | "none" };
export function integrationCodeCandidateFilter(): { sql: string; params: string[] };
