export interface EmbeddedAsset {
  mime: string;
  b64: string;
}

export const EMBEDDED_ASSETS: Record<string, EmbeddedAsset> = {};
