export function deletedAccountPath(googleConnected?: boolean, googleRevoked?: boolean) {
  return `/signin?accountDataDeleted=1&googleRevoked=${googleConnected && !googleRevoked ? "0" : "1"}`;
}

export async function withDeleteTimeout<T>(request: PromiseLike<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(request),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export type DeleteReauthMethod = "password" | "email-code";
/** Password accounts confirm inline; Google/code-only accounts get an email code. */
export function deleteReauthMethod(providers: readonly string[]): DeleteReauthMethod {
  return providers.includes("email") ? "password" : "email-code";
}
