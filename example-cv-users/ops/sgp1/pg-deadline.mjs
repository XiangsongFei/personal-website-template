export async function withinPgDeadline(operation, signal) {
  signal.throwIfAborted();
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([operation(), stopped]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
