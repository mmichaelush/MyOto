export async function withPreservedCleanup(work, cleanup, message, code) {
  let failure;
  try {
    return await work();
  } catch (error) {
    failure = { error };
    throw error;
  } finally {
    try {
      await cleanup();
    } catch (cleanupError) {
      const errors = failure ? [failure.error, cleanupError] : [cleanupError];
      throw Object.assign(
        new AggregateError(errors, message, { cause: errors[0] }),
        {
          code,
        },
      );
    }
  }
}
