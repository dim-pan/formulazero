/** Whether the stored session is a signed-in player, not a guest (read straight from storage, before Supabase loads). */
export const storedAccount = (): boolean => {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (!/^sb-.+-auth-token$/.test(k)) continue;
      const user = JSON.parse(localStorage.getItem(k) ?? 'null')?.user;
      if (user && user.is_anonymous === false) return true;
    }
  } catch { /* private mode */ }
  return false;
};
