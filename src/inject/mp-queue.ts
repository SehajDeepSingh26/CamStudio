/**
 * MediaPipe's loader keeps its start-up hook in a global variable, so two models (person
 * segmentation + hand tracking) must never load at the same moment. This runs loads one at a time.
 */
let chain: Promise<unknown> = Promise.resolve();

export function loadOneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => {});
  return run;
}
