/** Version of this SDK. Kept in sync with package.json (a test checks it). */
export const VERSION = '0.1.0';

/**
 * User-Agent sent with every request. The API sits behind Cloudflare, which
 * refuses requests without a recognisable User-Agent (403 "error code: 1010").
 */
export const USER_AGENT = `tornado-sdk-typescript/${VERSION}`;

/** Default API base URL. */
export const DEFAULT_BASE_URL = 'https://api.tornadoapi.io';
