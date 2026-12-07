/**
 * Lets CamStudio load its own scripts on sites that enforce Trusted Types (Google Meet and other
 * Google apps). Those sites refuse plain strings as script addresses, which blocked MediaPipe
 * (background effects, layouts, gestures) and the background-tab frame timer.
 *
 * We create one named policy, "camstudio", that vouches ONLY for:
 *   - files in CamStudio's own wasm/ folder (MediaPipe's loader), and
 *   - blob: URLs CamStudio created itself (the frame timer worker).
 * Everything else is refused by our policy, and nothing else on the page is affected: we do not
 * create a page-wide "default" policy, so the site's own security rules work exactly as before.
 * On sites without Trusted Types this changes nothing.
 */

interface ScriptUrlPolicy { createScriptURL(url: string): unknown }

let assetBase = '';                        // chrome-extension://<id>/, set once the bridge tells us
const ownBlobUrls = new Set<string>();     // blob: URLs we made ourselves
let policy: ScriptUrlPolicy | null | undefined; // undefined = not created yet

const isOurs = (url: string) =>
  (!!assetBase && url.startsWith(assetBase + 'wasm/')) || ownBlobUrls.has(url);

function getPolicy(): ScriptUrlPolicy | null {
  if (policy !== undefined) return policy;
  policy = null;
  const tt = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: object): ScriptUrlPolicy } }).trustedTypes;
  if (!tt) return null;
  try {
    policy = tt.createPolicy('camstudio', {
      createScriptURL: (url: string) => {
        if (isOurs(url)) return url;
        throw new TypeError(`[CamStudio] Refusing to vouch for a script that is not CamStudio's: ${url}`);
      },
    });
  } catch (err) {
    console.info("[CamStudio] This site does not allow CamStudio's Trusted Types policy; the AI models will run in CamStudio's helper frame instead:", err);
  }
  return policy;
}

/**
 * False when the site has Trusted Types rules that refuse our "camstudio" policy (e.g. Teams only
 * allows its own list of names), so MediaPipe's script cannot be loaded in the page.
 */
export function canVouchForScripts(): boolean {
  return !(globalThis as { trustedTypes?: unknown }).trustedTypes || getPolicy() !== null;
}

/** Called once the extension's file address is known (from the bridge). */
export function setAssetBase(base: string): void {
  assetBase = base;
}

/**
 * Use in place of a blob: URL we created for a script (e.g. new Worker(trustedBlobUrl(url))).
 * Returns the URL vouched for by our policy, or the plain string where that isn't needed or possible.
 */
export function trustedBlobUrl(url: string): string {
  ownBlobUrls.add(url);
  const p = getPolicy();
  if (!p) return url;
  try { return p.createScriptURL(url) as string; } catch { return url; }
}

/**
 * Runs `task` (a MediaPipe model load) while <script> elements accept CamStudio's own wasm/ files.
 * MediaPipe sets `script.src = "<our wasm loader>"` as a plain string; during the task that one
 * address is passed through our policy first. Any other address is passed on unchanged, so the
 * site's own scripts behave exactly as before. The original behaviour is restored right after.
 */
export async function withTrustedScripts<T>(task: () => Promise<T>): Promise<T> {
  const desc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
  const p = getPolicy();
  if (!p || !desc?.set || !assetBase) return task();

  Object.defineProperty(HTMLScriptElement.prototype, 'src', {
    ...desc,
    set(this: HTMLScriptElement, value: unknown) {
      desc.set!.call(this, typeof value === 'string' && isOurs(value) ? p.createScriptURL(value) : value);
    },
  });
  try {
    return await task();
  } finally {
    Object.defineProperty(HTMLScriptElement.prototype, 'src', desc);
  }
}
