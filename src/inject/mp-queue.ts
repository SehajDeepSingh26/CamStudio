/**
 * MediaPipe's loader keeps its start-up hook in a global variable, so two models (person
 * segmentation + hand tracking) must never load at the same moment. This runs loads one at a time,
 * each allowed to load MediaPipe's script on Trusted Types sites such as Meet (see trusted-urls.ts).
 */
import { withTrustedScripts } from './trusted-urls';

let chain: Promise<unknown> = Promise.resolve();

export function loadOneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(() => withTrustedScripts(task), () => withTrustedScripts(task));
  chain = run.catch(() => {});
  return run;
}
